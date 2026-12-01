import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { issueSessionTokens, verifyRefreshToken } from '../utils/jwt';
import { logActivity } from '../utils/activityLog';
import {
  RegisterInput,
  LoginInput,
  RefreshInput,
  ChangePasswordInput,
} from '../validators/auth.validators';

const SALT_ROUNDS = 10;

/** POST /api/auth/register — admin-only, creates a new user. */
export const register = asyncHandler(async (req: Request, res: Response) => {
  const { name, email, phone, password, role, teamId } = req.body as RegisterInput;
  // The User schema lowercases `email` on save (see models/User.ts), so a
  // case-sensitive findOne against the raw input can miss an existing
  // account that differs only by case — same normalization login() below
  // needs for the same reason.
  const normalizedEmail = email.toLowerCase().trim();

  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw ApiError.conflict('A user with this email already exists');
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const user = await User.create({
    name,
    email,
    phone,
    passwordHash,
    role,
    teamId: teamId || null,
  });

  await logActivity(req.user!.id, 'user.register', `User:${user._id}`, { email, role });

  sendSuccess(res, { user }, 'User registered successfully', 201);
});

/** POST /api/auth/login — { email, password } -> { accessToken, refreshToken, user }. */
export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body as LoginInput;
  // Case-insensitive lookup — a mobile keyboard auto-capitalizing the first
  // letter of the email field (common on Android), or someone just typing
  // "Admin@..." instead of "admin@...", would otherwise fail this findOne
  // even with the exact right account and password, and surface as a
  // misleading "Invalid email or password". The User schema itself always
  // stores email lowercased (see models/User.ts), so this just matches that.
  const user = await User.findOne({ email: email.toLowerCase().trim() }).select('+passwordHash');
  if (!user) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  if (user.status !== 'active') {
    throw ApiError.forbidden('This account has been deactivated. Contact your administrator.');
  }

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  // A temporary password set by an admin reset only works for a short time (P7-1). Said only after the
  // password itself matched, so this message never confirms an account to someone who does not know it.
  if (user.tempPasswordExpiresAt && user.tempPasswordExpiresAt.getTime() < Date.now()) {
    throw ApiError.unauthorized('This temporary password has expired. Ask your administrator to reset it again.');
  }

  const { accessToken, refreshToken } = issueSessionTokens(user);

  await logActivity(user._id, 'auth.login', `User:${user._id}`);

  // Populated *after* signing the tokens above, which need the raw
  // ObjectId (`user.teamId.toString()`) — populating first would silently
  // turn that into "[object Object]" (same trap fixed in users.controller.ts).
  await user.populate('teamId', 'name');

  sendSuccess(
    res,
    { accessToken, refreshToken, user: user.toJSON() },
    'Login successful'
  );
});

/** POST /api/auth/refresh — { refreshToken } -> { accessToken }. */
export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body as RefreshInput;

  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  const user = await User.findById(payload.sub);
  if (!user || user.status !== 'active') {
    throw ApiError.unauthorized('User no longer active');
  }

  // Revoked: the user's tokenVersion was bumped after this token was issued
  // (password change, role/team/status change, or "sign out everywhere").
  if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    throw ApiError.unauthorized('Session has been revoked. Please sign in again.');
  }

  const { accessToken } = issueSessionTokens(user);

  sendSuccess(res, { accessToken }, 'Token refreshed');
});

/**
 * POST /api/auth/logout — the client discards its tokens. With `?all=true`
 * the user's tokenVersion is bumped, revoking every refresh token on every
 * device ("sign out everywhere").
 */
export const logout = asyncHandler(async (req: Request, res: Response) => {
  if (req.user) {
    const all = req.query.all === 'true';
    if (all) {
      await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    }
    await logActivity(req.user.id, all ? 'auth.logout_all' : 'auth.logout', `User:${req.user.id}`);
  }
  sendSuccess(res, {}, 'Logged out successfully');
});

/** GET /api/auth/me — current user profile. */
export const me = asyncHandler(async (req: Request, res: Response) => {
  const user = await User.findById(req.user!.id).populate('teamId', 'name');
  if (!user) {
    throw ApiError.notFound('User not found');
  }
  sendSuccess(res, { user }, 'Current user profile');
});

/**
 * POST /api/auth/change-password — self-service, any authenticated role.
 * { currentPassword, newPassword }. Verifies currentPassword against the
 * stored hash, then updates to newPassword. While the account is on a temporary
 * password (`mustChangePassword`) the new password must differ from it, and a
 * successful change lifts the restriction (P7-1).
 */
export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword } = req.body as ChangePasswordInput;

  const user = await User.findById(req.user!.id).select('+passwordHash');
  if (!user) {
    throw ApiError.notFound('User not found');
  }

  const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isMatch) {
    throw ApiError.unauthorized('Current password is incorrect');
  }

  if (user.mustChangePassword && currentPassword === newPassword) {
    throw ApiError.badRequest('Choose a password different from the temporary one');
  }

  user.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  user.mustChangePassword = false;
  user.tempPasswordExpiresAt = null;
  // Revokes every other device's refresh token; this device gets a fresh
  // pair below so the person who just changed their password stays signed in.
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  await logActivity(req.user!.id, 'auth.change_password', `User:${user._id}`);

  sendSuccess(res, issueSessionTokens(user), 'Password changed successfully');
});
