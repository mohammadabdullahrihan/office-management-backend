import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { Role } from '../models/User';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  teamId?: string | null;
  /** "Must change password": set while User.mustChangePassword (P7-1); `authenticate` then only lets the change-password routes through. */
  mcp?: boolean;
}

export interface RefreshTokenPayload {
  sub: string;
  /** User.tokenVersion at issue time. Tokens issued before this field existed have none — treated as 0. */
  tv?: number;
}

/** `developer` is an alias of `admin` for authorization purposes. */
export function effectiveRole(role: Role): Role {
  return role === 'developer' ? 'admin' : role;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  const options: SignOptions = { expiresIn: env.jwtAccessExpires as SignOptions['expiresIn'] };
  return jwt.sign(payload, env.jwtAccessSecret, options);
}

export function signRefreshToken(payload: RefreshTokenPayload): string {
  const options: SignOptions = { expiresIn: env.jwtRefreshExpires as SignOptions['expiresIn'] };
  return jwt.sign(payload, env.jwtRefreshSecret, options);
}

/**
 * Signs the access + refresh pair for a user. Must be called with the raw
 * (unpopulated) user doc — `teamId.toString()` on a populated team yields
 * "[object Object]".
 */
export function issueSessionTokens(user: {
  _id: { toString(): string };
  role: Role;
  teamId?: { toString(): string } | null;
  tokenVersion?: number;
  mustChangePassword?: boolean;
}): { accessToken: string; refreshToken: string } {
  const sub = user._id.toString();
  return {
    // `developer` has exactly admin's permissions: the token carries the effective role.
    accessToken: signAccessToken({
      sub,
      role: effectiveRole(user.role),
      teamId: user.teamId ? user.teamId.toString() : null,
      ...(user.mustChangePassword ? { mcp: true } : {}),
    }),
    refreshToken: signRefreshToken({ sub, tv: user.tokenVersion ?? 0 }),
  };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.jwtAccessSecret) as AccessTokenPayload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, env.jwtRefreshSecret) as RefreshTokenPayload;
}
