/**
 * Turns a raw ActivityLog row (`action: "task.create"`, `target:
 * "Task:507f..."`) into the same plain-English phrasing the Overview
 * dashboard's Recent Activity feed already shows — extracted here so
 * `dashboard.controller.ts`'s buildRecentActivity() and
 * `activityLogs.controller.ts`'s admin audit log render identical,
 * non-technical-friendly text instead of two independent (and inevitably
 * drifting) copies of the same mapping.
 */

// Keys match the exact `action` string each controller passes to
// logActivity() — see grep across src/controllers/*.ts before editing this.
// 'leave.review', 'attendance.correction_review' and 'expense.review' are
// intentionally absent: each is ambiguous between approved and rejected, so
// describeAction() resolves them from meta.status instead.
const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'signed in',
  'auth.logout': 'signed out',
  'auth.change_password': 'changed their password',
  'auth.webauthn_register': 'registered a device for biometric login',
  'auth.webauthn_remove': 'removed a biometric login device',
  'auth.login_webauthn': 'signed in with biometrics',
  'user.register': 'joined the workspace',
  'user.create': 'added a new team member',
  'user.update': 'updated a team member',
  'user.reset_password': 'reset a team member\'s password',
  'user.delete': 'removed a team member',
  'team.create': 'created a team',
  'team.update': 'updated a team',
  'team.delete': 'deleted a team',
  'task.create': 'created a task',
  'task.update': 'updated a task',
  'task.delete': 'deleted a task',
  'task.comment': 'commented on a task',
  'task.visit': 'logged a site visit',
  'task.visit_update': 'edited a site visit',
  'task.visit_delete': 'deleted a site visit',
  'task.checklist_add': 'added a checklist item',
  'task.checklist_update': 'updated a checklist item',
  'task.checklist_delete': 'removed a checklist item',
  'attendance.checkin': 'checked in',
  'attendance.checkout': 'checked out',
  'leave.request': 'requested leave',
  'settings.update': 'updated the workspace settings',
  'property.create': 'added a property',
  'property.update': 'updated a property',
  'property.delete': 'deleted a property',
  'property.crm_sync': 'synced properties from the CRM',
  'crm.sync': 'synced records from the CRM',
  'tasktemplate.create': 'created a task template',
  'tasktemplate.update': 'updated a task template',
  'tasktemplate.delete': 'deleted a task template',
  'attendance.correction_request': 'requested an attendance correction',
  'expense.claim': 'submitted an expense claim',
  'task.recurring.generate': 'generated a recurring task instance',
};

/** Friendly noun for a `target` string's entity type — "Task:507f..." -> "task". Used only as a last-resort fallback when `meta` has no human title/name (see `describeTarget`). */
const TARGET_TYPE_LABELS: Record<string, string> = {
  Task: 'a task',
  User: 'a team member',
  Team: 'a team',
  Attendance: 'an attendance record',
  Visit: 'a site visit',
  LeaveRequest: 'a leave request',
  Settings: 'workspace settings',
  Notification: 'a notification',
  Property: 'a property',
  TaskTemplate: 'a task template',
  AttendanceCorrectionRequest: 'an attendance correction request',
  ExpenseClaim: 'an expense claim',
};

/** "created a task" / "approved a leave request" — the one place both dashboard and audit-log read this phrasing from. */
export function describeAction(action: string, meta: Record<string, unknown> = {}): string {
  if (action === 'leave.review') {
    return meta.status === 'approved' ? 'approved a leave request' : 'rejected a leave request';
  }
  if (action === 'attendance.correction_review') {
    return meta.status === 'approved' ? 'approved an attendance correction' : 'rejected an attendance correction';
  }
  if (action === 'expense.review') {
    return meta.status === 'approved' ? 'approved an expense claim' : 'rejected an expense claim';
  }
  return ACTION_LABELS[action] ?? action;
}

/**
 * A human name for *what* the action touched — prefers the actual title/name
 * recorded in `meta` at the time (e.g. a task's title), never the raw Mongo
 * ObjectId, which means nothing to a non-technical reader.
 *
 * `genericFallback` (default true): when no title/name/email was captured,
 * fall back to a generic noun ("a task", "a team") derived from the target's
 * entity type — for a full audit-log row, showing that noun still beats
 * showing nothing. The Overview dashboard's compact activity feed passes
 * `false` for this instead — there, the target clause is optional icing on
 * "{actor} {action}" ("Rifat created a task 'Survey Plot 4B'"), and a bare
 * "a task" with no title adds words without adding information.
 */
export function describeTarget(
  target: string,
  meta: Record<string, unknown> = {},
  { genericFallback = true }: { genericFallback?: boolean } = {},
): string | null {
  if (typeof meta.title === 'string' && meta.title.trim()) return meta.title;
  if (typeof meta.name === 'string' && meta.name.trim()) return meta.name;
  if (typeof meta.email === 'string' && meta.email.trim()) return meta.email;
  if (!genericFallback) return null;
  const [type] = target.split(':');
  return TARGET_TYPE_LABELS[type] ?? null;
}
