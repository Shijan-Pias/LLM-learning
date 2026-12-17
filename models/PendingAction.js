import mongoose from 'mongoose';

const PendingActionSchema = new mongoose.Schema(
  {
    actionId: { type: String, required: true, unique: true },
    customerId: { type: String, required: true, index: true },
    type: { type: String, enum: ['cancel_order'], required: true },
    params: { type: mongoose.Schema.Types.Mixed, required: true },
    summary: { type: mongoose.Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['pending', 'executing', 'done', 'rejected', 'expired', 'failed'],
      default: 'pending',
      index: true,
    },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const PendingAction = mongoose.model('PendingAction', PendingActionSchema);