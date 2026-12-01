import { Request, Response } from 'express';
import { Property } from '../models/Property';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { logActivity } from '../utils/activityLog';
import { areaOf, parseBdtAmount, parseSizeSqft } from '../utils/crmParse';
import { CrmApartmentRecord } from '../models/CrmApartmentRecord';
import { CrmFinanceRecord } from '../models/CrmFinanceRecord';
import { CrmExecutive } from '../models/CrmExecutive';
import {
  CrmApartmentRecordItem,
  CrmExecutiveItem,
  CrmFinanceRecordItem,
  CrmPropertyItem,
  SyncCrmApartmentRecordsInput,
  SyncCrmExecutivesInput,
  SyncCrmFinanceRecordsInput,
  SyncCrmPropertiesInput,
} from '../validators/integration.validators';

const CONCURRENCY = 20;

interface SyncFailure {
  externalId: string;
  message: string;
}

/**
 * POST /api/integrations/crm/properties — the CRM pushes up to 200 records; each one is upserted
 * by (source 'crm', externalId), so re-sending the same batch is safe (idempotent).
 *
 *  - New row: created with status `available` unless the item carries one; `createdBy` is the
 *    oldest active admin/developer (the integration has no user of its own).
 *  - Existing row: title, address, coordinates, notes and contact are overwritten from the CRM.
 *    `status` is only overwritten when the item sends one, so staff changes survive a re-sync.
 *  - A row that fails (e.g. a validation error in Mongo) is reported in `failed`; the rest go through.
 */
export const syncCrmProperties = asyncHandler(async (req: Request, res: Response) => {
  const { items } = req.body as SyncCrmPropertiesInput;

  const actor = await User.findOne({ role: { $in: ['admin', 'developer'] }, status: 'active' })
    .sort({ createdAt: 1 })
    .select('_id');
  if (!actor) throw ApiError.internal('No active admin to attribute the synced properties to');

  let created = 0;
  let updated = 0;
  const failed: SyncFailure[] = [];

  const upsertOne = async (item: CrmPropertyItem): Promise<void> => {
    const { externalId, status, ...fields } = item;
    const set: Record<string, unknown> = { ...fields };
    const setOnInsert: Record<string, unknown> = { source: 'crm', externalId, createdBy: actor._id };
    if (status) set.status = status;
    else setOnInsert.status = 'available';

    try {
      const result = await Property.updateOne(
        { source: 'crm', externalId },
        { $set: set, $setOnInsert: setOnInsert },
        { upsert: true, runValidators: true }
      );
      if (result.upsertedCount === 1) created += 1;
      else updated += 1; // matched an existing row (timestamps always change, so there is no "unchanged")
    } catch (error) {
      failed.push({ externalId, message: (error as Error).message });
    }
  };

  for (let i = 0; i < items.length; i += CONCURRENCY) {
    await Promise.all(items.slice(i, i + CONCURRENCY).map(upsertOne));
  }

  await logActivity(actor._id, 'property.crm_sync', 'Property:batch', {
    received: items.length,
    created,
    updated,
    failed: failed.length,
  });

  sendSuccess(res, { received: items.length, created, updated, failed }, 'CRM properties synced');
});

// ---------------------------------------------------------------------------
// Apartment records and finance records (P6-4, P6-5)
// ---------------------------------------------------------------------------

interface BatchResult {
  created: number;
  updated: number;
  /** `removed: true` items for records this app never had: nothing to hide, nothing created. */
  ignored: number;
  failed: SyncFailure[];
}

/** Upserts items by (kind, externalId) with limited concurrency; one bad row never stops the rest. */
async function upsertRecords<T extends { kind: string; externalId: string }>(
  items: T[],
  write: (item: T) => Promise<{ upsertedCount: number; matchedCount: number }>
): Promise<BatchResult> {
  const result: BatchResult = { created: 0, updated: 0, ignored: 0, failed: [] };
  const one = async (item: T): Promise<void> => {
    try {
      const r = await write(item);
      if (r.upsertedCount === 1) result.created += 1;
      else if (r.matchedCount === 0) result.ignored += 1;
      else result.updated += 1;
    } catch (error) {
      result.failed.push({ externalId: `${item.kind}:${item.externalId}`, message: (error as Error).message });
    }
  };
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    await Promise.all(items.slice(i, i + CONCURRENCY).map(one));
  }
  return result;
}

/** Only keys that were sent are written, so a missing field in a re-sync never wipes a stored one. */
function definedOnly<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

const toDate = (v: string | null | undefined): Date | null | undefined =>
  v === undefined ? undefined : v === null ? null : new Date(v);

/**
 * POST /api/integrations/crm/apartment-records — the CRM pushes up to 200 records of its apartment
 * family; each is upserted by (kind, externalId), so re-sending is safe. The price and size texts are
 * also parsed into numbers (priceValue, sizeSqft) for sorting and filtering. `removed: true` hides a
 * record that was soft-deleted in the CRM.
 */
export const syncCrmApartmentRecords = asyncHandler(async (req: Request, res: Response) => {
  const { items } = req.body as SyncCrmApartmentRecordsInput;

  const result = await upsertRecords<CrmApartmentRecordItem>(items, (item) => {
    const { kind, externalId, date, removed, ...rest } = item;
    // A record deleted in the CRM only hides a row we already have; it never creates one.
    if (removed) {
      return CrmApartmentRecord.updateOne({ kind, externalId }, { $set: { removed: true, syncedAt: new Date() } });
    }
    const set = definedOnly({
      ...rest,
      area: item.location !== undefined ? areaOf(item.location) : undefined,
      priceValue: item.price !== undefined ? parseBdtAmount(item.price) : undefined,
      sizeSqft: item.size !== undefined ? parseSizeSqft(item.size) : undefined,
      date: toDate(date),
      removed: false,
      syncedAt: new Date(),
    });
    return CrmApartmentRecord.updateOne({ kind, externalId }, { $set: set }, { upsert: true, runValidators: true });
  });

  await logSync(req, 'apartment-records', items.length, result);
  sendSuccess(res, { received: items.length, ...result }, 'CRM apartment records synced');
});

/**
 * POST /api/integrations/crm/finance-records — same contract as above for the CRM's money records.
 * Read-only data: nothing in this app edits or deletes them.
 */
export const syncCrmFinanceRecords = asyncHandler(async (req: Request, res: Response) => {
  const { items } = req.body as SyncCrmFinanceRecordsInput;

  const result = await upsertRecords<CrmFinanceRecordItem>(items, (item) => {
    const { kind, externalId, date, dueDate, removed, ...rest } = item;
    if (removed) {
      return CrmFinanceRecord.updateOne({ kind, externalId }, { $set: { removed: true, syncedAt: new Date() } });
    }
    const set = definedOnly({
      ...rest,
      date: toDate(date),
      dueDate: toDate(dueDate),
      removed: false,
      syncedAt: new Date(),
    });
    return CrmFinanceRecord.updateOne({ kind, externalId }, { $set: set }, { upsert: true, runValidators: true });
  });

  await logSync(req, 'finance-records', items.length, result);
  sendSuccess(res, { received: items.length, ...result }, 'CRM finance records synced');
});

/**
 * POST /api/integrations/crm/executives — the CRM's "Executive Data" contacts, same contract as the other
 * record endpoints: upsert by `externalId`, `removed: true` only hides a row we already have.
 */
export const syncCrmExecutives = asyncHandler(async (req: Request, res: Response) => {
  const { items } = req.body as SyncCrmExecutivesInput;

  // upsertRecords keys failures by `${kind}:${externalId}`; the executives have a single kind.
  const result = await upsertRecords<CrmExecutiveItem & { kind: string }>(
    items.map((i) => ({ ...i, kind: 'executive' })),
    (item) => {
      const { externalId, date, removed, phone, sl } = item;
      if (removed) {
        return CrmExecutive.updateOne({ externalId }, { $set: { removed: true, syncedAt: new Date() } });
      }
      const set = definedOnly({
        sl,
        slNo: sl !== undefined ? parseSizeSqft(sl) : undefined,
        name: item.name,
        phone,
        reference: item.reference,
        address: item.address,
        extra: item.extra,
        crmCreatedAt: toDate(date),
        removed: false,
        syncedAt: new Date(),
      });
      return CrmExecutive.updateOne({ externalId }, { $set: set }, { upsert: true, runValidators: true });
    }
  );

  await logSync(req, 'executives', items.length, result);
  sendSuccess(res, { received: items.length, ...result }, 'CRM executives synced');
});

/** Same attribution as the property sync: the oldest active admin/developer (the integration has no user). */
async function logSync(_req: Request, what: string, received: number, result: BatchResult): Promise<void> {
  const actor = await User.findOne({ role: { $in: ['admin', 'developer'] }, status: 'active' })
    .sort({ createdAt: 1 })
    .select('_id');
  if (!actor) return;
  await logActivity(actor._id, 'crm.sync', `Crm:${what}`, {
    received,
    created: result.created,
    updated: result.updated,
    ignored: result.ignored,
    failed: result.failed.length,
  });
}
