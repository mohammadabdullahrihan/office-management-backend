import { Types } from 'mongoose';
import { User } from '../models/User';
import { Team } from '../models/Team';
import { Notification, NotificationType } from '../models/Notification';
import { sendPushToUser } from '../services/push';

export interface NotifyPayload {
  title: string;
  body: string;
  type: NotificationType;
}

/** A user with no `notificationPreferences[type]` set at all — including
 * every user created before this field (or this specific type) existed —
 * must read as "on". Only an explicit `false` turns a type off. */
function isNotificationEnabled(prefs: Partial<Record<string, boolean>> | undefined, type: NotificationType): boolean {
  return prefs?.[type] !== false;
}

/**
 * Central fan-out for "create a Notification row + best-effort push" —
 * every controller/service that notifies users (task assignment, leave
 * review, comment mentions, deadline reminders, ...) should call this
 * instead of touching `Notification.insertMany`/`sendPushToUser` directly.
 * Looks up each recipient's `notificationPreferences[type]` and silently
 * drops anyone who's turned that category off, so callers never need to
 * check preferences themselves.
 */
export async function notifyUsers(
  recipientIds: Iterable<string | Types.ObjectId>,
  payload: NotifyPayload
): Promise<void> {
  const ids = Array.from(new Set(Array.from(recipientIds, (id) => id.toString()))).filter(Boolean);
  if (ids.length === 0) return;

  const recipients = await User.find({ _id: { $in: ids } })
    .select('notificationPreferences')
    .lean();
  const enabledIds = recipients
    .filter((u) => isNotificationEnabled(u.notificationPreferences, payload.type))
    .map((u) => u._id.toString());

  if (enabledIds.length === 0) return;

  await Notification.insertMany(
    enabledIds.map((userId) => ({
      userId,
      title: payload.title,
      body: payload.body,
      type: payload.type,
    }))
  );

  enabledIds.forEach((userId) => {
    sendPushToUser(userId, { title: payload.title, body: payload.body, type: payload.type }).catch(() => undefined);
  });
}

/**
 * Who should hear that an employee submitted work on a task: every active
 * admin, the task's creator, and the moderator(s) of the assignees' teams,
 * minus the actor. Same visibility as `assertTaskAccess`, so nobody is told
 * about a task they cannot open. A moderator with no team never matches
 * (`teamId: { $in: [] }`), so the filter can't widen to everyone.
 */
export async function taskReviewerIds(
  task: { createdBy: Types.ObjectId | string; assignedTo: Array<Types.ObjectId | string> },
  actorId: string
): Promise<string[]> {
  const assigneeIds = task.assignedTo.map(String);
  const teamIds = await User.find({ _id: { $in: assigneeIds }, teamId: { $ne: null } }).distinct('teamId');
  const reviewers = await User.find({
    status: 'active',
    $or: [
      { role: 'admin' },
      { _id: task.createdBy, role: { $in: ['admin', 'moderator'] } },
      { role: 'moderator', teamId: { $in: teamIds } },
    ],
  }).distinct('_id');
  return reviewers.map(String).filter((id) => id !== actorId);
}

/**
 * Fan a "work submitted on a task" notification out to `taskReviewerIds`.
 * `build` receives the actor's display name (the access token carries none).
 */
export async function notifyTaskReviewers(
  task: { createdBy: Types.ObjectId | string; assignedTo: Array<Types.ObjectId | string> },
  actorId: string,
  build: (actorName: string) => NotifyPayload
): Promise<void> {
  const reviewers = await taskReviewerIds(task, actorId);
  if (reviewers.length === 0) return;
  const actor = await User.findById(actorId).select('name').lean();
  await notifyUsers(reviewers, build(actor?.name ?? 'An employee'));
}

/** Every active admin. */
export async function activeAdminIds(): Promise<string[]> {
  return (await User.find({ role: 'admin', status: 'active' }).distinct('_id')).map(String);
}

/**
 * Active moderators who act for a team: those whose own `teamId` is the team
 * (the ones scope.ts lets open and review its rows) plus the team's designated
 * `moderatorId`. The two are set independently (editing a team never touches
 * `User.teamId`), so looking at `Team.moderatorId` alone missed the moderator
 * who really manages the team, and returned a deactivated one without noticing.
 */
export async function teamModeratorIds(teamId: Types.ObjectId | string | null | undefined): Promise<string[]> {
  if (!teamId) return [];
  const team = await Team.findById(teamId).select('moderatorId').lean();
  return (
    await User.find({
      status: 'active',
      role: 'moderator',
      $or: [{ teamId }, ...(team?.moderatorId ? [{ _id: team.moderatorId }] : [])],
    }).distinct('_id')
  ).map(String);
}

/**
 * Who reviews a request (leave, attendance correction, expense claim) made by
 * `requesterId`: every active admin and the moderators of the requester's team,
 * minus the requester. Moderators here are only those with `User.teamId` equal
 * to the team, because those are the ones the review endpoints let in.
 */
export async function requestReviewerIds(requesterId: string): Promise<string[]> {
  const requester = await User.findById(requesterId).select('teamId').lean();
  const reviewers = await User.find({
    status: 'active',
    $or: [{ role: 'admin' }, ...(requester?.teamId ? [{ role: 'moderator', teamId: requester.teamId }] : [])],
  }).distinct('_id');
  return reviewers.map(String).filter((id) => id !== requesterId);
}

/** Fan a "someone submitted a request" notification out to `requestReviewerIds`. */
export async function notifyRequestReviewers(
  requesterId: string,
  build: (requesterName: string) => NotifyPayload
): Promise<void> {
  const reviewers = await requestReviewerIds(requesterId);
  if (reviewers.length === 0) return;
  const requester = await User.findById(requesterId).select('name').lean();
  await notifyUsers(reviewers, build(requester?.name ?? 'An employee'));
}
