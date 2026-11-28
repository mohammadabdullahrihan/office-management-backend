import { LeaveRequest, LeaveType } from '../models/LeaveRequest';
import { Settings, ILeavePolicy } from '../models/Settings';
import { TZDate } from '@date-fns/tz';
import { DEFAULT_TIMEZONE, inZone, isWeekend } from './businessTime';

// Mirrors Settings.ts's own schema defaults — used only if the Settings
// singleton hasn't been created yet, same fallback convention as
// utils/workingHours.ts's DEFAULT_WORKING_HOURS.
const DEFAULT_LEAVE_POLICY: ILeavePolicy = { casual: 10, sick: 10, earned: 15 };

// Leave types that count against an annual allocation. 'unpaid' deliberately
// has no allocation/balance entry — it's not meant to be limited.
const ALLOCATED_TYPES: Array<Exclude<LeaveType, 'unpaid'>> = ['casual', 'sick', 'earned'];

/** Sun–Thu count; Fri + Sat are the weekend (utils/businessTime.ts). Days are business-timezone calendar days. */
function businessDaysBetween(start: Date, end: Date, tz: string): number {
  let count = 0;
  const cursor = inZone(start, tz);
  cursor.setHours(0, 0, 0, 0);
  const last = inZone(end, tz);
  last.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= last.getTime()) {
    if (!isWeekend(new Date(cursor.getTime()), tz)) count += 1;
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
  year?: number
): Promise<LeaveBalanceEntry[]> {
  const settings = await Settings.findOne().lean();
  const policy = settings?.leavePolicy ?? DEFAULT_LEAVE_POLICY;
  const tz = settings?.timezone || DEFAULT_TIMEZONE;

  // The year boundaries are the business zone's, not the server's.
  const ref = year === undefined ? inZone(new Date(), tz) : new TZDate(year, 5, 15, 12, 0, 0, tz);
  const yearStart = new TZDate(ref.getFullYear(), 0, 1, 0, 0, 0, 0, tz);
  const yearEnd = new TZDate(ref.getFullYear(), 11, 31, 23, 59, 59, 999, tz);

  const approved = await LeaveRequest.find({
    userId,
    status: 'approved',
    startDate: { $gte: new Date(yearStart.getTime()), $lte: new Date(yearEnd.getTime()) },
  }).lean();

  const usedByType: Record<string, number> = { casual: 0, sick: 0, earned: 0 };
  for (const lr of approved) {
    const type = lr.type ?? 'casual';
    if (type === 'unpaid') continue;
    usedByType[type] = (usedByType[type] ?? 0) + businessDaysBetween(lr.startDate, lr.endDate, tz);
  }

  return ALLOCATED_TYPES.map((type) => {
    const allocated = policy[type];
    const used = usedByType[type] ?? 0;
    return { type, allocated, used, remaining: Math.max(0, allocated - used) };
  });
}
