import { Schema, model, Document } from 'mongoose';

/**
 * Pending WebAuthn ceremony challenge, keyed `reg:<userId>` or
 * `login:<email>`. Lives in MongoDB (not process memory) so the "/options"
 * and "/verify" calls of one ceremony can land on different serverless
 * instances. The TTL index sweeps expired rows (roughly once a minute);
 * services/webauthnChallengeStore.ts also checks `expiresAt` itself because
 * the sweeper isn't instant.
 */
export interface IWebAuthnChallenge extends Document {
  key: string;
  challenge: string;
  expiresAt: Date;
}

const webAuthnChallengeSchema = new Schema<IWebAuthnChallenge>({
  key: { type: String, required: true, unique: true },
  challenge: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});

webAuthnChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const WebAuthnChallenge = model<IWebAuthnChallenge>('WebAuthnChallenge', webAuthnChallengeSchema);
