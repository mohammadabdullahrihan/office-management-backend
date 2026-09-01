import { Schema, model, Document, Types } from 'mongoose';

/**
 * One row per browser subscription returned by `PushManager.subscribe()`.
 * A user can have multiple (different browsers/devices). Upserted by
 * `endpoint` on (re)subscribe — see src/controllers/push.controller.ts.
 */
export interface IPushSubscription extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: Date;
}

const pushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

pushSubscriptionSchema.index({ userId: 1 });

export const PushSubscription = model<IPushSubscription>('PushSubscription', pushSubscriptionSchema);
