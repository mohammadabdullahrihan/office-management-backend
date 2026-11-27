import { LeaveRequest, LeaveType } from '../models/LeaveRequest';
import { Settings, ILeavePolicy } from '../models/Settings';

// Mirrors Settings.ts's own schema defaults — used only if the Settings
// singleton hasn't been created yet, same fallback convention as
// utils/workingHours.ts's DEFAULT_WORKING_HOURS.
const DEFAULT_LEAVE_POLICY: ILeavePolicy = { casual: 10, sick: 10, earned: 15 };

// Leave types that count against an annual allocation. 'unpaid' deliberately
// has no allocation/balance entry — it's not meant to be limited.
const ALLOCATED_TYPES: Array<Exclude<LeaveType, 'unpaid'>> = ['casual', 'sick', 'earned'];

/** Bangladesh work-week convention used throughout this codebase (weekend is
 * Friday + Saturday) — see services/reminders.ts's own `isWeekend`. */
function isWeekend(date: Date): boolean {
  const day = date.getDay();
  return day === 5 || day === 6;
}

/** Inclusive count of non-weekend calendar days between `start` and `end`. */
function businessDaysBetween(start: Date, end: Date): number {
  let count = 0;
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const last = new Date(end);
  last.setHours(0, 0, 0, 0);
  while (cursor <= last) {
    if (!isWeekend(cursor)) count += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export interface LeaveBalanceEntry {
  type: Exclude<LeaveType, 'unpaid'>;
  allocated: number;
  used: number;
  remaining: number;
}

/**
 * Remaining leave balance per type, computed on the fly as
 * `allocation - business days taken via APPROVED requests starting in the
 * given calendar year` — deliberately not a stored/decremented counter, so
 * there's no yearly-reset cron to get wrong and no risk of the stored value
 * drifting from what LeaveRequest actually records.
 */
export async function computeLeaveBalance(
  userId: string,
  year: number = new Date().getFullYear()
): Promise<LeaveBalanceEntry[]> {
  const settings = await Settings.findOne().lean();
  const policy = settings?.leavePolicy ?? DEFAULT_LEAVE_POLICY;

  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);

  const approved = await LeaveRequest.find({
    userId,
    status: 'approved',
    startDate: { $gte: yearStart, $lte: yearEnd },
  }).lean();

  const usedByType: Record<string, number> = { casual: 0, sick: 0, earned: 0 };
  for (const lr of approved) {
    const type = lr.type ?? 'casual';
    if (type === 'unpaid') continue;
    usedByType[type] = (usedByType[type] ?? 0) + businessDaysBetween(lr.startDate, lr.endDate);
  }

  return ALLOCATED_TYPES.map((type) => {
    const allocated = policy[type];
    const used = usedByType[type] ?? 0;
    return { type, allocated, used, remaining: Math.max(0, allocated - used) };
  });
}
