import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { Property, IProperty } from '../models/Property';
import { Task } from '../models/Task';
import { Visit } from '../models/Visit';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { CreatePropertyInput, UpdatePropertyInput, importPropertyRowSchema } from '../validators/property.validators';

const BULK_IMPORT_MAX_ROWS = 200;

/**
 * GET /api/properties — open to any authenticated role (employees need to
 * pick a property while logging a task/visit), not just admin/moderator.
 * Optional `?status=`/`?search=` (matches the text index on title+address).
 */
export const listProperties = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<IProperty> = {};

  if (req.query.status) filter.status = req.query.status;
  if (req.query.search) filter.$text = { $search: String(req.query.search) };

  const [items, total] = await Promise.all([
    Property.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Property.countDocuments(filter),
  ]);

  // Per-page task/visit counts — same aggregate-then-Map-lookup pattern as
  // tasks.controller.ts's listTasks (one aggregation per page, not one query
  // per property).
  const propertyIds = items.map((p) => p._id);
  const [taskCounts, visitCounts] = await Promise.all([
    Task.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { propertyId: { $in: propertyIds } } },
      { $group: { _id: '$propertyId', count: { $sum: 1 } } },
    ]),
    Visit.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { propertyId: { $in: propertyIds } } },
      { $group: { _id: '$propertyId', count: { $sum: 1 } } },
    ]),
  ]);
  const taskCountMap = new Map(taskCounts.map((c) => [c._id.toString(), c.count]));
  const visitCountMap = new Map(visitCounts.map((c) => [c._id.toString(), c.count]));

  const itemsWithCounts = items.map((property) => ({
    ...property.toObject(),
    taskCount: taskCountMap.get(property._id.toString()) ?? 0,
    visitCount: visitCountMap.get(property._id.toString()) ?? 0,
  }));

  sendPaginated(res, { items: itemsWithCounts, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/**
 * GET /api/properties/:id — enriched with task/visit counts (same shape as
 * the list endpoint's per-row counts) plus a short list of the properties'
 * most-recently-touched tasks, for the frontend's detail drawer. Nothing
 * heavier than that: a full visit history/timeline is out of scope here.
 */
export const getProperty = asyncHandler(async (req: Request, res: Response) => {
  const property = await Property.findById(req.params.id);
  if (!property) throw ApiError.notFound('Property not found');

  const [taskCount, visitCount, recentTasks] = await Promise.all([
    Task.countDocuments({ propertyId: property._id }),
    Visit.countDocuments({ propertyId: property._id }),
    Task.find({ propertyId: property._id })
      .sort({ updatedAt: -1 })
      .limit(5)
      .select('title status priority updatedAt')
      .lean(),
  ]);

  sendSuccess(res, { property: { ...property.toObject(), taskCount, visitCount }, recentTasks }, 'Property fetched');
});

/** POST /api/properties — admin & moderator only. */
export const createProperty = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as CreatePropertyInput;

  const property = await Property.create({ ...body, createdBy: req.user!.id });

  await logActivity(req.user!.id, 'property.create', `Property:${property._id}`, { title: property.title });

  sendSuccess(res, { property }, 'Property created successfully', 201);
});

/** PATCH /api/properties/:id — admin & moderator only. */
export const updateProperty = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdatePropertyInput;
  const property = await Property.findById(req.params.id);
  if (!property) throw ApiError.notFound('Property not found');

  if (body.title !== undefined) property.title = body.title;
  if (body.address !== undefined) property.address = body.address;
  if (body.lat !== undefined) property.lat = body.lat;
  if (body.lng !== undefined) property.lng = body.lng;
  if (body.status !== undefined) property.status = body.status;
  if (body.notes !== undefined) property.notes = body.notes;
  if (body.contactName !== undefined) property.contactName = body.contactName;
  if (body.contactPhone !== undefined) property.contactPhone = body.contactPhone;

  await property.save();

  await logActivity(req.user!.id, 'property.update', `Property:${property._id}`, { fields: Object.keys(body) });

  sendSuccess(res, { property }, 'Property updated successfully');
});

/** DELETE /api/properties/:id — admin & moderator only. */
export const deleteProperty = asyncHandler(async (req: Request, res: Response) => {
  const property = await Property.findById(req.params.id);
  if (!property) throw ApiError.notFound('Property not found');

  await property.deleteOne();

  await logActivity(req.user!.id, 'property.delete', `Property:${req.params.id}`);

  sendSuccess(res, {}, 'Property deleted successfully');
});

interface BulkImportPropertyFailed {
  row: number;
  title: string;
  reason: string;
}

/**
 * POST /api/properties/bulk-import — admin only. Body: { properties:
 * [{title, address, contactName?, contactPhone?}] }, capped at 200 rows.
 * Same partial-success shape as users.controller.ts's bulkImportUsers: a bad
 * row is recorded in `failed` without aborting the rest of the batch, always
 * responds 200 with both `created`/`failed` arrays.
 */
export const bulkImportProperties = asyncHandler(async (req: Request, res: Response) => {
  const rows = req.body?.properties;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw ApiError.badRequest('properties must be a non-empty array');
  }
  if (rows.length > BULK_IMPORT_MAX_ROWS) {
    throw ApiError.badRequest(`A single import is capped at ${BULK_IMPORT_MAX_ROWS} rows`);
  }

  const created: string[] = [];
  const failed: BulkImportPropertyFailed[] = [];

  for (let i = 0; i < rows.length; i++) {
    const rowNumber = i + 1;
    const rawRow = rows[i] as Record<string, unknown> | undefined;
    const titleForReport = typeof rawRow?.title === 'string' ? rawRow.title : '';

    const parsed = importPropertyRowSchema.safeParse(rawRow);
    if (!parsed.success) {
      const reason = parsed.error.issues.map((issue) => issue.message).join('; ');
      failed.push({ row: rowNumber, title: titleForReport, reason });
      continue;
    }

    try {
      const property = await Property.create({ ...parsed.data, createdBy: req.user!.id });
      await logActivity(req.user!.id, 'property.create', `Property:${property._id}`, {
        title: property.title,
        via: 'bulk-import',
      });
      created.push(property.title);
    } catch (error) {
      failed.push({ row: rowNumber, title: titleForReport, reason: (error as Error).message || 'Failed to create property' });
    }
  }

  sendSuccess(res, { created, failed }, 'Bulk import processed');
});
