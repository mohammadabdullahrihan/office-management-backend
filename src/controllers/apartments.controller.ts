import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { Task, ITask } from '../models/Task';
import { Visit } from '../models/Visit';
import { APARTMENT_KINDS, ApartmentKind, CrmApartmentRecord, ICrmApartmentRecord } from '../models/CrmApartmentRecord';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { escapeRegex } from '../utils/crmParse';
import { scopeTaskFilter } from '../utils/scope';

const SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { date: -1, createdAt: -1 },
  price_asc: { priceValue: 1, createdAt: -1 },
  price_desc: { priceValue: -1, createdAt: -1 },
  size_desc: { sizeSqft: -1, createdAt: -1 },
  size_asc: { sizeSqft: 1, createdAt: -1 },
};

const num = (v: unknown): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

function parseKind(value: unknown): ApartmentKind {
  if (value === undefined || value === '') return 'apartment';
  if (!(APARTMENT_KINDS as readonly string[]).includes(String(value))) {
    throw ApiError.badRequest(`kind must be one of: ${APARTMENT_KINDS.join(', ')}`);
  }
  return value as ApartmentKind;
}

/**
 * GET /api/apartments — the CRM's apartment records (admin and moderator, read-only).
 * `?kind=` (default apartment) · `?search=` (location, developer, owner, reference, name) · `?area=` ·
 * `?minPrice=&maxPrice=` (taka) · `?minSize=&maxSize=` (sqft) · `?sort=newest|price_asc|price_desc|size_desc|size_asc`.
 */
export const listApartments = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const kind = parseKind(req.query.kind);
  const filter: FilterQuery<ICrmApartmentRecord> = { kind, removed: false };

  const search = String(req.query.search ?? '').trim().slice(0, 100);
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ location: rx }, { developer: rx }, { ownerName: rx }, { reference: rx }, { name: rx }, { facilities: rx }];
  }
  if (req.query.area) filter.area = String(req.query.area);

  const minPrice = num(req.query.minPrice);
  const maxPrice = num(req.query.maxPrice);
  if (minPrice !== undefined || maxPrice !== undefined) {
    filter.priceValue = {
      ...(minPrice !== undefined ? { $gte: minPrice } : {}),
      ...(maxPrice !== undefined ? { $lte: maxPrice } : {}),
    };
  }
  const minSize = num(req.query.minSize);
  const maxSize = num(req.query.maxSize);
  if (minSize !== undefined || maxSize !== undefined) {
    filter.sizeSqft = {
      ...(minSize !== undefined ? { $gte: minSize } : {}),
      ...(maxSize !== undefined ? { $lte: maxSize } : {}),
    };
  }

  const sort = SORTS[String(req.query.sort ?? 'newest')] ?? SORTS.newest;

  const [items, total] = await Promise.all([
    CrmApartmentRecord.find(filter).sort(sort).skip(skip).limit(limit),
    CrmApartmentRecord.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * GET /api/apartments/version — when the newest record arrived from the CRM. The Apartments page asks this every
 * few seconds (one tiny indexed read) and reloads its lists only when the value changes, so a change made in the
 * CRM shows up on screen within seconds without anyone refreshing.
 */
export const apartmentsVersion = asyncHandler(async (_req: Request, res: Response) => {
  const last = await CrmApartmentRecord.findOne().sort({ syncedAt: -1 }).select('syncedAt');
  sendSuccess(res, { version: last?.syncedAt?.toISOString() ?? null }, 'Apartments version');
});

/**
 * GET /api/apartments/summary — counts per kind, plus price stats and the busiest areas for the
 * chosen `?kind=` (default apartment), so the page's numbers match the tab being viewed.
 */
export const apartmentsSummary = asyncHandler(async (req: Request, res: Response) => {
  const kind = parseKind(req.query.kind);
  const [kindCounts, priceStats, topAreas, last] = await Promise.all([
    CrmApartmentRecord.aggregate<{ _id: ApartmentKind; count: number }>([
      { $match: { removed: false } },
      { $group: { _id: '$kind', count: { $sum: 1 } } },
    ]),
    CrmApartmentRecord.aggregate<{ avg: number; min: number; max: number; priced: number; avgSize: number }>([
      { $match: { kind, removed: false, priceValue: { $ne: null } } },
      {
        $group: {
          _id: null,
          avg: { $avg: '$priceValue' },
          min: { $min: '$priceValue' },
          max: { $max: '$priceValue' },
          avgSize: { $avg: '$sizeSqft' },
          priced: { $sum: 1 },
        },
      },
    ]),
    CrmApartmentRecord.aggregate<{ _id: string; count: number }>([
      { $match: { kind, removed: false, area: { $nin: [null, ''] } } },
      { $group: { _id: '$area', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 12 },
    ]),
    CrmApartmentRecord.findOne().sort({ syncedAt: -1 }).select('syncedAt'),
  ]);

  const counts = Object.fromEntries(APARTMENT_KINDS.map((k) => [k, 0])) as Record<ApartmentKind, number>;
  for (const row of kindCounts) counts[row._id] = row.count;

  const stats = priceStats[0];
  sendSuccess(
    res,
    {
      kind,
      counts,
      price: stats
        ? { average: Math.round(stats.avg), min: stats.min, max: stats.max, priced: stats.priced, averageSizeSqft: Math.round(stats.avgSize || 0) }
        : null,
      topAreas: topAreas.map((a) => ({ area: a._id, count: a.count })),
      lastSyncedAt: last?.syncedAt ?? null,
    },
    'Apartment summary'
  );
});

/**
 * GET /api/apartments/:id — one CRM record plus the work done against it (P6-9): how many tasks are linked to it,
 * how many site visits were logged under those tasks, and the 5 most recently touched tasks. Counted only over the
 * tasks the caller may see (a moderator: their own team's), so another team's task titles never leak here.
 */
export const getApartment = asyncHandler(async (req: Request, res: Response) => {
  const record = await CrmApartmentRecord.findOne({ _id: req.params.id, removed: false });
  if (!record) throw ApiError.notFound('Apartment not found');

  const taskFilter: FilterQuery<ITask> = { apartmentRecordId: record._id };
  await scopeTaskFilter(req, taskFilter);

  const [taskIds, recentTasks] = await Promise.all([
    Task.find(taskFilter).distinct('_id'),
    Task.find(taskFilter).sort({ updatedAt: -1 }).limit(5).select('title status priority updatedAt').lean(),
  ]);
  const visitCount = taskIds.length > 0 ? await Visit.countDocuments({ taskId: { $in: taskIds } }) : 0;

  sendSuccess(
    res,
    { record: { ...record.toObject(), taskCount: taskIds.length, visitCount }, recentTasks },
    'Apartment fetched'
  );
});
