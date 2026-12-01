import { Request, Response } from 'express';
import { FilterQuery } from 'mongoose';
import { CrmFinanceRecord, FINANCE_KINDS, FinanceKind, ICrmFinanceRecord } from '../models/CrmFinanceRecord';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { escapeRegex } from '../utils/crmParse';

const MONTHS_BACK = 12;
const FINANCE_STATUSES = ['unpaid', 'partially', 'paid', 'converted', 'open'];

function parseDate(value: unknown, name: string): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`${name} must be a valid date`);
  return d;
}

/**
 * GET /api/finance — the CRM's money records (admin only, read-only).
 * `?kind=income|expense|invoice|payment|quote` · `?status=` (unpaid | partially | paid | converted | open) · `?search=` (title, party, reference, project) ·
 * `?from=&to=` (ISO dates, on the record's own date).
 */
export const listFinance = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<ICrmFinanceRecord> = { removed: false };

  if (req.query.kind !== undefined && req.query.kind !== '') {
    if (!(FINANCE_KINDS as readonly string[]).includes(String(req.query.kind))) {
      throw ApiError.badRequest(`kind must be one of: ${FINANCE_KINDS.join(', ')}`);
    }
    filter.kind = req.query.kind as FinanceKind;
  }

  if (req.query.status !== undefined && req.query.status !== '') {
    const status = String(req.query.status);
    if (!FINANCE_STATUSES.includes(status)) throw ApiError.badRequest(`status must be one of: ${FINANCE_STATUSES.join(', ')}`);
    filter.status = status;
  }

  const search = String(req.query.search ?? '').trim().slice(0, 100);
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: rx }, { party: rx }, { reference: rx }, { projectName: rx }, { number: rx }, { category: rx }];
  }

  const from = parseDate(req.query.from, 'from');
  const to = parseDate(req.query.to, 'to');
  if (from || to) filter.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };

  const [items, total] = await Promise.all([
    CrmFinanceRecord.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit),
    CrmFinanceRecord.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** GET /api/finance/version — when the newest record arrived from the CRM (see apartmentsVersion). */
export const financeVersion = asyncHandler(async (_req: Request, res: Response) => {
  const last = await CrmFinanceRecord.findOne().sort({ syncedAt: -1 }).select('syncedAt');
  sendSuccess(res, { version: last?.syncedAt?.toISOString() ?? null }, 'Finance version');
});

interface MonthRow {
  _id: { month: string; kind: FinanceKind };
  total: number;
}

/** Last 12 months as "YYYY-MM", oldest first, so the chart has a bar even for empty months. */
function lastMonths(now: Date): string[] {
  const out: string[] = [];
  for (let i = MONTHS_BACK - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/**
 * GET /api/finance/summary — totals for the Finance page.
 *  - income / expense / net: the CRM's project income and project expenses.
 *  - invoices: billed, paid, due and how many are overdue.
 *  - payments: money received against invoices.
 *  - byMonth: income vs expense for the last 12 months.
 *  - topCategories: where the income comes from and where the money goes.
 * Amounts are summed as plain numbers (the CRM works in one currency, taka).
 */
export const financeSummary = asyncHandler(async (_req: Request, res: Response) => {
  const now = new Date();
  const base = { removed: false } as const;
  const monthsFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (MONTHS_BACK - 1), 1));

  const [totals, invoiceRows, byMonthRows, categories, recent, last] = await Promise.all([
    CrmFinanceRecord.aggregate<{ _id: FinanceKind; total: number; count: number }>([
      { $match: base },
      { $group: { _id: '$kind', total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    CrmFinanceRecord.aggregate<{ billed: number; paid: number; due: number; overdue: number; unpaid: number }>([
      { $match: { ...base, kind: 'invoice' } },
      {
        $group: {
          _id: null,
          billed: { $sum: '$amount' },
          paid: { $sum: '$paidAmount' },
          due: { $sum: { $max: [0, { $subtract: ['$amount', '$paidAmount'] }] } },
          unpaid: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 0, 1] } },
          overdue: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ['$status', 'paid'] }, { $lt: ['$dueDate', now] }, { $ne: ['$dueDate', null] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    CrmFinanceRecord.aggregate<MonthRow>([
      { $match: { ...base, kind: { $in: ['income', 'expense'] }, date: { $gte: monthsFrom } } },
      {
        $group: {
          _id: { month: { $dateToString: { format: '%Y-%m', date: '$date', timezone: 'UTC' } }, kind: '$kind' },
          total: { $sum: '$amount' },
        },
      },
    ]),
    CrmFinanceRecord.aggregate<{ _id: { kind: FinanceKind; category: string }; total: number; count: number }>([
      { $match: { ...base, kind: { $in: ['income', 'expense'] } } },
      { $group: { _id: { kind: '$kind', category: { $ifNull: ['$category', 'Other'] } }, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]),
    CrmFinanceRecord.find(base).sort({ date: -1, createdAt: -1 }).limit(8),
    CrmFinanceRecord.findOne().sort({ syncedAt: -1 }).select('syncedAt'),
  ]);

  const byKind = Object.fromEntries(FINANCE_KINDS.map((k) => [k, { total: 0, count: 0 }])) as Record<FinanceKind, { total: number; count: number }>;
  for (const row of totals) byKind[row._id] = { total: row.total, count: row.count };

  const inv = invoiceRows[0] ?? { billed: 0, paid: 0, due: 0, overdue: 0, unpaid: 0 };

  const months = lastMonths(now);
  const monthMap = new Map<string, { income: number; expense: number }>(months.map((m) => [m, { income: 0, expense: 0 }]));
  for (const row of byMonthRows) {
    const slot = monthMap.get(row._id.month);
    if (slot && (row._id.kind === 'income' || row._id.kind === 'expense')) slot[row._id.kind] += row.total;
  }

  const topCategories = (kind: 'income' | 'expense') =>
    categories
      .filter((c) => c._id.kind === kind)
      .slice(0, 8)
      .map((c) => ({ category: c._id.category, total: c.total, count: c.count }));

  sendSuccess(
    res,
    {
      income: byKind.income,
      expense: byKind.expense,
      net: byKind.income.total - byKind.expense.total,
      invoices: {
        count: byKind.invoice.count,
        billed: inv.billed,
        paid: inv.paid,
        due: inv.due,
        unpaid: inv.unpaid,
        overdue: inv.overdue,
      },
      payments: byKind.payment,
      quotes: byKind.quote,
      byMonth: months.map((m) => ({ month: m, ...monthMap.get(m)! })),
      topCategories: { income: topCategories('income'), expense: topCategories('expense') },
      recent,
      lastSyncedAt: last?.syncedAt ?? null,
    },
    'Finance summary'
  );
});
