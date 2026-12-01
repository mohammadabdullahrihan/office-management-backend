import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { FilterQuery, Types } from 'mongoose';
import { User, IUser } from '../models/User';
import { Team } from '../models/Team';
import { Task } from '../models/Task';
import { Attendance } from '../models/Attendance';
import { Visit } from '../models/Visit';
import { TaskComment } from '../models/TaskComment';
import { LeaveRequest } from '../models/LeaveRequest';
import { Notification } from '../models/Notification';
import { ReminderLog } from '../models/ReminderLog';
import { PushSubscription } from '../models/PushSubscription';
import { WebAuthnCredential } from '../models/WebAuthnCredential';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { getPagination } from '../utils/pagination';
import { logActivity } from '../utils/activityLog';
import { generateTempPassword, TEMP_PASSWORD_TTL_MINUTES } from '../utils/password';
import { CreateUserInput, UpdateUserInput, importUserRowSchema } from '../validators/user.validators';

const SALT_ROUNDS = 10;
const BULK_IMPORT_MAX_ROWS = 200;

/**
 * GET /api/users — admin sees everyone, moderator sees only own team,
 * employee is not allowed (route is guarded separately for write ops).
 */
export const listUsers = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, skip } = getPagination(req);
  const filter: FilterQuery<IUser> = {};

  if (req.query.role) filter.role = req.query.role;
  if (req.query.status) filter.status = req.query.status;

  if (req.user!.role === 'moderator') {
    // Applied last and never overridable by ?teamId= — a moderator only
    // ever sees their own team (none at all if they have no team).
    if (!req.user!.teamId) {
      sendPaginated(res, { items: [], page, limit, total: 0, totalPages: 1 });
      return;
    }
    filter.teamId = req.user!.teamId;
  } else if (req.query.teamId) {
    filter.teamId = req.query.teamId;
  }

  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('teamId', 'name'),
    User.countDocuments(filter),
  ]);

  sendPaginated(res, { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 });
});

/** GET /api/users/:id */
export const getUser = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.params.id).populate('teamId', 'name');
  if (!user) throw ApiError.notFound('User not found');

  // teamId is populated above (so the API can return the team's name, not just
  // its raw ObjectId) — extract the id from either shape before comparing.
  const userTeamId = (user.teamId as unknown as { _id?: Types.ObjectId })?._id ?? user.teamId;
  if (
    req.user!.role === 'moderator' &&
    String(user._id) !== req.user!.id &&
    (!req.user!.teamId || String(userTeamId) !== String(req.user!.teamId))
  ) {
    throw ApiError.forbidden('You can only view users in your own team');
  }

  sendSuccess(res, { user }, 'User fetched');
});

/**
 * Why a moderator may not create a user with this role/team, or null when it is fine (P8-1). A moderator adds
 * employees to their OWN team, nothing else; admin is not restricted.
 */
function moderatorCreateProblem(req: Request, role: string, teamId: string | null | undefined): string | null {
  if (req.user!.role !== 'moderator') return null;
  if (!req.user!.teamId) return 'You have no team yet, so you cannot add people';
  if (role !== 'employee') return 'Moderators can only add employees';
  if (teamId && String(teamId) !== String(req.user!.teamId)) return 'You can only add people to your own team';
  return null;
}

/** POST /api/users — admin (any role, any team) or moderator (employees of their own team, P8-1). */
export const createUser = asyncHandler(async (req: Request, res: Response) => {
  const { name, email, phone, password, role, teamId: requestedTeamId, status, avatarUrl } = req.body as CreateUserInput;

  const problem = moderatorCreateProblem(req, role, requestedTeamId);
  if (problem) throw ApiError.forbidden(problem);
  // A moderator's new employee always joins the moderator's own team, even when the form left it empty.
  const teamId = req.user!.role === 'moderator' ? req.user!.teamId : requestedTeamId;

  // See auth.controller.ts's login() for why this normalization matters —
  // the schema always stores email lowercased, so an un-normalized findOne
  // here could miss an existing account differing only by case.
  const existing = await User.findOne({ email: email.toLowerCase().trim() });
  if (existing) throw ApiError.conflict('A user with this email already exists');

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const user = await User.create({
    name,
    email,
    phone,
    passwordHash,
    role,
    teamId: teamId || null,
    status,
    avatarUrl,
  });

  await logActivity(req.user!.id, 'user.create', `User:${user._id}`, { email, role });

  sendSuccess(res, { user }, 'User created successfully', 201);
});

/**
 * PATCH /api/users/:id — admin: full access to anyone. Moderator: full
 * access within their own team. Anyone (including employees, who have no
 * other write access to /users at all): may always update their *own*
 * record, but only name/phone/avatarUrl — not email, role, status, teamId
 * or password (password goes through the dedicated, current-password-
 * verifying POST /api/auth/change-password instead).
 */
export const updateUser = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as UpdateUserInput;
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  const isSelf = req.user!.id === String(user._id);
  const isAdmin = req.user!.role === 'admin';
  const isModerator = req.user!.role === 'moderator';

  if (!isSelf && !isAdmin && !isModerator) {
    throw ApiError.forbidden('You do not have permission to update this user');
  }
  // Any non-admin editing themselves — employees *and* moderators — may only
  // touch profile fields; a moderator must not be able to move themselves to
  // another team or reactivate/rename their own account.
  if (isSelf && !isAdmin) {
    const restrictedFields = (['email', 'role', 'status', 'teamId', 'password'] as const).filter(
      (field) => body[field] !== undefined
    );
    if (restrictedFields.length > 0) {
      throw ApiError.forbidden('You can only update your name, phone and photo');
    }
  }
  if (isModerator && !isSelf) {
    if (!req.user!.teamId || String(user.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only update users in your own team');
    }
    if (user.role !== 'employee') {
      throw ApiError.forbidden('Moderators can only update employees');
    }
    if (body.teamId && String(body.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only move a member out of your team, not into another team');
    }
  }

  // A password is only ever set by the server (reset) or by its owner (change-password) — P7-1.
  if (body.password !== undefined) {
    throw ApiError.badRequest('Passwords cannot be set here. Use POST /api/users/:id/reset-password');
  }

  // Changes that must end the user's existing sessions (see P1-1 / tokenVersion).
  const revokesSessions =
    (body.role !== undefined && isAdmin && body.role !== user.role) ||
    (body.status === 'inactive' && user.status !== 'inactive') ||
    (body.teamId !== undefined && String(body.teamId || null) !== String(user.teamId || null));

  if (body.email && body.email.toLowerCase().trim() !== user.email) {
    const existing = await User.findOne({ email: body.email.toLowerCase().trim() });
    if (existing) throw ApiError.conflict('A user with this email already exists');
    user.email = body.email;
  }

  if (body.name !== undefined) user.name = body.name;
  if (body.phone !== undefined) user.phone = body.phone;
  if (body.avatarUrl !== undefined) user.avatarUrl = body.avatarUrl;
  if (body.teamId !== undefined) user.teamId = body.teamId ? new Types.ObjectId(body.teamId) : null;
  if (body.status !== undefined) user.status = body.status;
  // Only admin may change role (isPrivileged-only fields are also blocked above for a self-update).
  if (body.role !== undefined && req.user!.role === 'admin') user.role = body.role;
  if (revokesSessions) user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  // Merge, not replace — omitted keys keep whatever the user already had
  // (including the schema's own per-key defaults for a brand-new document).
  if (body.notificationPreferences !== undefined) {
    user.notificationPreferences = { ...user.notificationPreferences, ...body.notificationPreferences };
  }

  await user.save();

  await logActivity(req.user!.id, 'user.update', `User:${user._id}`, { fields: Object.keys(body) });

  // Same populate-before-responding note as tasks.controller.ts's updateTask
  // — this response feeds the frontend's user-store update directly
  // (setUser(updated) on Settings/Profile's account card), so an
  // unpopulated teamId here would blank out the "Team" line after any edit.
  await user.populate('teamId', 'name');

  sendSuccess(res, { user }, 'User updated successfully');
});

interface BulkImportCreated {
  email: string;
  name: string;
  tempPassword: string;
}

interface BulkImportFailed {
  row: number;
  email: string;
  reason: string;
}

/**
 * POST /api/users/bulk-import — admin; a moderator too, but only employees of their own team (P8-1). Body: { users: [{name, email,
 * phone?, role, teamId?}] }, capped at 200 rows. Each row is validated and
 * created independently — a bad row (invalid shape, duplicate email against
 * an existing user or another row earlier in the same batch) is recorded in
 * `failed` without aborting the rest of the batch. Always responds 200 with
 * both `created` and `failed` arrays, even if every row failed — this is a
 * partial-success report, not an all-or-nothing transaction.
 */
export const bulkImportUsers = asyncHandler(async (req: Request, res: Response) => {
  const rows = req.body?.users;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw ApiError.badRequest('users must be a non-empty array');
  }
  if (rows.length > BULK_IMPORT_MAX_ROWS) {
    throw ApiError.badRequest(`A single import is capped at ${BULK_IMPORT_MAX_ROWS} rows`);
  }

  const created: BulkImportCreated[] = [];
  const failed: BulkImportFailed[] = [];
  // Emails already committed to `created` in this batch, so a later row that
  // reuses one is caught as a duplicate without another DB round-trip.
  const emailsInBatch = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const rowNumber = i + 1;
    const rawRow = rows[i] as Record<string, unknown> | undefined;
    const emailForReport = typeof rawRow?.email === 'string' ? rawRow.email : '';

    const parsed = importUserRowSchema.safeParse(rawRow);
    if (!parsed.success) {
      const reason = parsed.error.issues.map((issue) => issue.message).join('; ');
      failed.push({ row: rowNumber, email: emailForReport, reason });
      continue;
    }

    const { name, email, phone, role, teamId: requestedTeamId } = parsed.data;
    const normalizedEmail = email.toLowerCase();

    // A moderator's rows are held to the same rule as POST /users: this row fails, the rest carry on.
    const problem = moderatorCreateProblem(req, role, requestedTeamId);
    if (problem) {
      failed.push({ row: rowNumber, email, reason: problem });
      continue;
    }
    const teamId = req.user!.role === 'moderator' ? req.user!.teamId : requestedTeamId;

    if (emailsInBatch.has(normalizedEmail)) {
      failed.push({ row: rowNumber, email, reason: 'Duplicate email within this import batch' });
      continue;
    }

    try {
      const existing = await User.findOne({ email: normalizedEmail });
      if (existing) {
        failed.push({ row: rowNumber, email, reason: 'A user with this email already exists' });
        continue;
      }

      const tempPassword = generateTempPassword();
      const passwordHash = await bcrypt.hash(tempPassword, SALT_ROUNDS);
      const user = await User.create({
        name,
        email,
        phone,
        passwordHash,
        role,
        teamId: teamId || null,
        status: 'active',
      });

      await logActivity(req.user!.id, 'user.create', `User:${user._id}`, { email, role, via: 'bulk-import' });

      emailsInBatch.add(normalizedEmail);
      created.push({ email, name, tempPassword });
    } catch (error) {
      failed.push({ row: rowNumber, email, reason: (error as Error).message || 'Failed to create user' });
    }
  }

  sendSuccess(res, { created, failed }, 'Bulk import processed');
});

/**
 * POST /api/users/:id/reset-password — admin (anyone but themselves) or a moderator (employees of their own team).
 * The SERVER generates the temporary password (CSPRNG) and returns it once: it only signs in for
 * TEMP_PASSWORD_TTL_MINUTES, and the session it opens is held to POST /auth/change-password (P7-1).
 * Ends every session the user has (tokenVersion). The password is never logged.
 */
export const resetUserPassword = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  if (String(user._id) === req.user!.id) {
    throw ApiError.badRequest('Use "Change password" to change your own password');
  }
  if (req.user!.role === 'moderator') {
    if (!req.user!.teamId || String(user.teamId) !== String(req.user!.teamId)) {
      throw ApiError.forbidden('You can only reset passwords of users in your own team');
    }
    if (user.role !== 'employee') {
      throw ApiError.forbidden('Moderators can only reset the password of employees');
    }
  }

  const tempPassword = generateTempPassword();
  const expiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MINUTES * 60 * 1000);
  user.passwordHash = await bcrypt.hash(tempPassword, SALT_ROUNDS);
  user.mustChangePassword = true;
  user.tempPasswordExpiresAt = expiresAt;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  await logActivity(req.user!.id, 'user.reset_password', `User:${user._id}`, { expiresAt: expiresAt.toISOString() });

  // The response carries a secret: never let a proxy or the browser cache keep it.
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, { tempPassword, expiresAt }, 'Password reset');
});

/**
 * DELETE /api/users/:id — admin only. Hard delete is reserved for accounts
 * with no work history (e.g. a mistyped import row). Anyone who has tasks,
 * attendance, visits, comments or leave on record must be deactivated
 * instead — deleting them would leave dangling references in all of those
 * collections and silently rewrite past reports.
 */
export const deleteUser = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found');

  if (String(user._id) === req.user!.id) {
    throw ApiError.badRequest('You cannot delete your own account');
  }
  if (user.role === 'admin' && user.status === 'active') {
    const otherAdmins = await User.countDocuments({ role: 'admin', status: 'active', _id: { $ne: user._id } });
    if (otherAdmins === 0) throw ApiError.badRequest('You cannot delete the last active admin');
  }

  const hasHistory = await Promise.all([
    Task.exists({ $or: [{ assignedTo: user._id }, { createdBy: user._id }] }),
    Attendance.exists({ userId: user._id }),
    Visit.exists({ userId: user._id }),
    TaskComment.exists({ userId: user._id }),
    LeaveRequest.exists({ $or: [{ userId: user._id }, { reviewedBy: user._id }] }),
  ]).then((results) => results.some(Boolean));
  if (hasHistory) {
    throw ApiError.conflict('This user has work history. Deactivate the account instead of deleting it.');
  }

  await Promise.all([
    Team.updateMany({ moderatorId: user._id }, { $set: { moderatorId: null } }),
    PushSubscription.deleteMany({ userId: user._id }),
    WebAuthnCredential.deleteMany({ userId: user._id }),
    Notification.deleteMany({ userId: user._id }),
    ReminderLog.deleteMany({ userId: user._id }),
  ]);
  await user.deleteOne();

  await logActivity(req.user!.id, 'user.delete', `User:${req.params.id}`, { email: user.email });

  sendSuccess(res, {}, 'User deleted successfully');
});
