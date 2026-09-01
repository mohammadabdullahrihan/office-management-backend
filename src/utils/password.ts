import crypto from 'crypto';

/**
 * Generates a random temporary password (mixed case + digits, 12 chars by
 * default). Server-side counterpart of the frontend's `generateTempPassword`
 * (see office-management-frontend/src/lib/utils.jsx) — used by bulk user
 * import, where each imported row needs its own temp password generated
 * server-side rather than round-tripped from the client. Uses
 * `crypto.randomInt` (CSPRNG) rather than `Math.random`.
 */
export function generateTempPassword(length = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[crypto.randomInt(chars.length)];
  }
  return out;
}
