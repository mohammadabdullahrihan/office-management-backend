/**
 * Short-lived, single-use challenge store for the WebAuthn ceremony
 * (register or login). In-memory is fine here: this app runs as a single
 * Node process (see plan.md's architecture — no Redis/cluster in scope),
 * and a challenge only needs to survive the few seconds between the
 * "/options" call and the matching "/verify" call from the same browser.
 * A restart simply invalidates any in-flight ceremony, which is harmless
 * — the user just retries.
 */
const TTL_MS = 5 * 60 * 1000; // 5 minutes — generous for a biometric prompt

type Entry = { challenge: string; expiresAt: number };
const store = new Map<string, Entry>();

export function setChallenge(key: string, challenge: string): void {
  store.set(key, { challenge, expiresAt: Date.now() + TTL_MS });
}

/** Single-use: reading a challenge always removes it, so it can't be replayed. */
export function takeChallenge(key: string): string | null {
  const entry = store.get(key);
  store.delete(key);
  if (!entry || Date.now() > entry.expiresAt) return null;
  return entry.challenge;
}
