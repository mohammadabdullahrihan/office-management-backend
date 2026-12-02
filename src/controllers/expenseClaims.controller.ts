import { Request, Response } from 'express';
import { FilterQuery, Types } from 'mongoose';
import { ExpenseClaim, IExpenseClaim } from '../models/ExpenseClaim';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { notifyUsers, notifyRequestReviewers } from '../utils/notify';
import { myTeamMemberIds } from '../utils/scope';
import { CreateExpenseClaimInput, ReviewExpenseClaimInput } from '../validators/expenseClaims.validators';

/** POST /api/expense-claims — any authenticated user claims an expense for themselves. */
export const createExpenseClaim = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as CreateExpenseClaimInput;

  const claim = await ExpenseClaim.create({
    ...body,
    userId: req.user!.id,
    status: 'pending',
  });

  await notifyRequestReviewers(req.user!.id, (name) => ({
    title: 'Expense claim',
    body: `${name} submitted an expense claim of ${claim.amount}.`,
    type: 'expense_status',
  }));

  await logActivity(req.user!.id, 'expense.claim', `ExpenseClaim:${claim._id}`, { amount: claim.amount });

  sendSuccess(res, { claim }, 'Expense claim submitted successfully', 201);
});

/**
 * GET /api/expense-claims
 * - admin: all claims
 * - moderator: claims from their own team
 * - employee: only their own claims
 */
export const listExpenseClaims = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<IExpenseClaim> = {};

  if (req.user!.role === 'employee') {
    filter.userId = req.user!.id;
  } else if (req.user!.role === 'moderator') {
    // myTeamMemberIds is [] for a moderator with no team; `{ teamId: null }` would match every team-less user.
    filter.userId = { $in: await myTeamMemberIds(req) };
  } else if (req.query.userId) {
    filter.userId = req.query.userId;
  }

  if (req.query.status) filter.status = req.query.status;

  // Date-range filter (both optional, either or both may be given) — powers
  // the frontend's monthly expense report export.
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(String(req.query.from));
    if (req.query.to) filter.date.$lte = new Date(String(req.query.to));
  }

  const [items, total] = await Promise.all([
    ExpenseClaim.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('userId', 'name avatarUrl'),
    ExpenseClaim.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** PATCH /api/expense-claims/:id — approve/reject, admin & moderator only. */
export const reviewExpenseClaim = asyncHandler(async (req: Request, res: Response) => {
  const { status } = req.body as ReviewExpenseClaimInput;

  const claim = await ExpenseClaim.findById(req.params.id);
  if (!claim) throw ApiError.notFound('Expense claim not found');

  if (String(claim.userId) === req.user!.id) {
    throw ApiError.forbidden('You cannot review your own expense claim');
  }
  if (req.user!.role === 'moderator') {
    const requester = await User.findById(claim.userId);
    if (!requester || !req.user!.teamId || String(requester.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only review expense claims from your own team');
    }
  }
  if (claim.status !== 'pending') {
    throw ApiError.conflict(`This claim has already been ${claim.status}`);
  }

  // Atomic claim: only one of two simultaneous reviews can move the claim out of `pending`.
  const reviewed = await ExpenseClaim.findOneAndUpdate(
    { _id: claim._id, status: 'pending' },
    { $set: { status, reviewedBy: new Types.ObjectId(req.user!.id) } },
    { new: true }
  );
  if (!reviewed) throw ApiError.conflict('This claim has already been reviewed');

  await notifyUsers([reviewed.userId], {
    title: `Expense claim ${status}`,
    body: `Your expense claim of ${reviewed.amount} was ${status}.`,
    type: 'expense_status',
  });

  await logActivity(req.user!.id, 'expense.review', `ExpenseClaim:${reviewed._id}`, { status });

  await reviewed.populate('userId', 'name avatarUrl');

  sendSuccess(res, { claim: reviewed }, `Expense claim ${status}`);
});
