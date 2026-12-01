import crypto from 'crypto';

/** How long a password set by "reset password" can still be used to sign in (P7-1). */
export const TEMP_PASSWORD_TTL_MINUTES = 5;

/**
 * Generates a random temporary password (mixed case + digits, 12 chars by
 * default). Used by bulk user import and by the admin "reset password" action
 * (POST /users/:id/reset-password), so a temporary password is never created
 * in a browser. Uses `crypto.randomInt` (CSPRNG) rather than `Math.random`.
 */
export function generateTempPassword(length = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[crypto.randomInt(chars.length)];
  }
  return out;
}
