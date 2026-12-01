import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ApiError } from '../utils/ApiError';
import { verifyAccessToken } from '../utils/jwt';

/** Machine-readable reason in `errors[0].code` of the 403 a "must change password" session gets (P7-1). */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

function authenticateRequest(req: Request, next: NextFunction, allowPendingPasswordChange: boolean): void {
  const header = req.headers.authorization;

  if (!header || !header.startsWith('Bearer ')) {
    next(ApiError.unauthorized('Missing or malformed Authorization header'));
    return;
  }

  const token = header.slice('Bearer '.length).trim();

  try {
    const payload = verifyAccessToken(token);
    req.user = {
      id: payload.sub,
      role: payload.role,
      teamId: payload.teamId ?? null,
      mustChangePassword: payload.mcp === true,
    };
    // Secure by default: every route that uses plain `authenticate` refuses a session that is
    // still on a temporary password. Only the few routes that let the user fix that opt out.
    if (req.user.mustChangePassword && !allowPendingPasswordChange) {
      next(
        new ApiError(403, 'You must choose a new password before you can continue', [
          { code: PASSWORD_CHANGE_REQUIRED },
        ])
      );
      return;
    }
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      next(ApiError.unauthorized('Access token expired'));
      return;
    }
    next(ApiError.unauthorized('Invalid access token'));
  }
}

/**
 * Verifies the `Authorization: Bearer <accessToken>` header and attaches
 * `req.user = { id, role, teamId }` for downstream handlers/RBAC guards.
 * A session that is still on a temporary password (`mcp` claim, P7-1) gets
 * 403 `PASSWORD_CHANGE_REQUIRED` here.
 */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  authenticateRequest(req, next, false);
}

/**
 * Same as `authenticate`, but lets a "must change password" session through. Only for
 * `GET /auth/me`, `POST /auth/change-password` and `POST /auth/logout`.
 */
export function authenticateAllowingPasswordChange(req: Request, _res: Response, next: NextFunction): void {
  authenticateRequest(req, next, true);
}
