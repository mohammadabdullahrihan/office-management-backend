import { Schema, model, Document, Types } from 'mongoose';

/**
 * One row per registered authenticator (fingerprint sensor, Face ID, a
 * platform passkey, a security key, …) a user has added for biometric
 * login. A user can register multiple — one per device/browser, same
 * pattern as PushSubscription. All binary fields are stored as base64url
 * strings (what @simplewebauthn/server produces/expects), never raw
 * Buffers, so this reads identically whether Mongoose returns a doc or a
 * `.lean()` plain object.
 */
export interface IWebAuthnCredential extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  credentialId: string; // base64url — the authenticator's unique credential ID
  publicKey: string; // base64url-encoded COSE public key
  counter: number; // signature counter, replay-attack detection
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  transports: string[]; // e.g. ['internal'], ['usb','nfc']
  label: string; // user-facing name, e.g. "Chrome on macOS" — derived from User-Agent at registration time
  lastUsedAt: Date | null;
  createdAt: Date;
}

const webAuthnCredentialSchema = new Schema<IWebAuthnCredential>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    credentialId: { type: String, required: true, unique: true },
    publicKey: { type: String, required: true },
    counter: { type: Number, required: true, default: 0 },
    deviceType: { type: String, enum: ['singleDevice', 'multiDevice'], required: true },
    backedUp: { type: Boolean, required: true, default: false },
    transports: { type: [String], default: [] },
    label: { type: String, required: true },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

webAuthnCredentialSchema.index({ userId: 1 });

export const WebAuthnCredential = model<IWebAuthnCredential>('WebAuthnCredential', webAuthnCredentialSchema);
