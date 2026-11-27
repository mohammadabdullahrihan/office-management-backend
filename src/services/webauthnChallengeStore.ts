import { WebAuthnChallenge } from '../models/WebAuthnChallenge';

/**
 * Short-lived, single-use challenge store for the WebAuthn ceremony
 * (register or login). Backed by MongoDB rather than an in-memory Map: on a
 * serverless deploy the "/options" and matching "/verify" requests can hit
 * different instances, and an in-memory challenge would simply be missing
 * on the second one.
 */
const TTL_MS = 5 * 60 * 1000; // 5 minutes — generous for a biometric prompt

/** Starting a new ceremony for the same key replaces any previous challenge. */
export async function setChallenge(key: string, challenge: string): Promise<void> {
  await WebAuthnChallenge.updateOne(
    { key },
    { $set: { challenge, expiresAt: new Date(Date.now() + TTL_MS) } },
    { upsert: true }
  );
}

/** Single-use: reading a challenge atomically removes it, so it can't be replayed. */
export async function takeChallenge(key: string): Promise<string | null> {
  const entry = await WebAuthnChallenge.findOneAndDelete({ key }).lean();
  if (!entry || entry.expiresAt.getTime() < Date.now()) return null;
  return entry.challenge;
}
