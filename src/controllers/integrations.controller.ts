import { Request, Response } from 'express';
import { Property } from '../models/Property';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { logActivity } from '../utils/activityLog';
import { CrmPropertyItem, SyncCrmPropertiesInput } from '../validators/integration.validators';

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
