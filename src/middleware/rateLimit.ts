import rateLimit from 'express-rate-limit';

/**
 * Guards the credential-checking endpoints (password login + WebAuthn login
 * challenge/verify) against brute-force and credential-stuffing — these are
 * the only routes where a client controls an unbounded number of guesses
 * against a secret. Keyed by IP; 10 attempts / 15 minutes is generous enough
 * for a real user who fat-fingers a password twice, tight enough to make
 * guessing a password impractical. `standardHeaders` surfaces RateLimit-* so
 * a well-behaved client (or this app's own axios interceptor) can back off
 * cleanly instead of hammering a 429 in a retry loop.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts. Please wait a few minutes and try again.' },
});

/**
 * Looser, defense-in-depth ceiling on every other `/api/*` route — high
 * enough that normal app usage (dashboard polling, live map, notification
 * bell) never comes close, low enough to blunt a scripted hammering of any
 * single endpoint. `authLimiter` above is the one that actually matters for
 * credential-guessing; this just stops the rest of the API being an
 * unthrottled amplifier.
 */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please slow down and try again shortly.' },
});
