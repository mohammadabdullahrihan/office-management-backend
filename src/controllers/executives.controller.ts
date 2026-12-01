import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { CrmExecutive, ICrmExecutive } from '../models/CrmExecutive';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { getPagination } from '../utils/pagination';
import { escapeRegex } from '../utils/crmParse';

/**
 * GET /api/executives — the CRM's Executive Data directory (admin and moderator, read-only).
 * `?search=` matches name, phone, reference and address as plain text; `?reference=` is an exact match.
 * Ordered like the CRM: by serial number, then name.
 */
export const listExecutives = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<ICrmExecutive> = { removed: false };

  const search = String(req.query.search ?? '').trim().slice(0, 100);
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: rx }, { phone: rx }, { reference: rx }, { address: rx }, { sl: rx }];
  }
  if (req.query.reference) filter.reference = String(req.query.reference);

  const [items, total] = await Promise.all([
    CrmExecutive.find(filter).sort({ slNo: 1, name: 1 }).skip(skip).limit(limit),
    CrmExecutive.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** GET /api/executives/summary — total, how many have a phone and an address, and the most common references. */
export const executivesSummary = asyncHandler(async (_req: Request, res: Response) => {
  const base = { removed: false } as const;
  const [total, withPhone, withAddress, topReferences, last] = await Promise.all([
    CrmExecutive.countDocuments(base),
    CrmExecutive.countDocuments({ ...base, phone: { $nin: [null, ''] } }),
    CrmExecutive.countDocuments({ ...base, address: { $nin: [null, ''] } }),
    CrmExecutive.aggregate<{ _id: string; count: number }>([
      { $match: { ...base, reference: { $nin: [null, ''] } } },
      { $group: { _id: '$reference', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 10 },
    ]),
    CrmExecutive.findOne().sort({ syncedAt: -1 }).select('syncedAt'),
  ]);

  sendSuccess(
    res,
    {
      total,
      withPhone,
      withAddress,
      topReferences: topReferences.map((r) => ({ reference: r._id, count: r.count })),
      lastSyncedAt: last?.syncedAt ?? null,
    },
    'Executive summary'
  );
});

/** GET /api/executives/version — when the newest record arrived from the CRM (the page polls this, see apartmentsVersion). */
export const executivesVersion = asyncHandler(async (_req: Request, res: Response) => {
  const last = await CrmExecutive.findOne().sort({ syncedAt: -1 }).select('syncedAt');
  sendSuccess(res, { version: last?.syncedAt?.toISOString() ?? null }, 'Executives version');
});
