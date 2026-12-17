import mongoose from 'mongoose';

const ItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    qty: { type: Number, min: 1, required: true },
    priceBdt: { type: Number, min: 0, required: true },
  },
  { _id: false }
);

const OrderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true },
    customerId: { type: String, required: true, index: true },
    items: { type: [ItemSchema], default: [] },
    totalBdt: { type: Number, required: true },
    status: {
      type: String,
      enum: ['placed', 'packed', 'shipped', 'delivered', 'cancelled'],
      required: true,
    },
        cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
    city: { type: String, required: true },
    deliveryAddress: { type: String, required: true }, // ব্যক্তিগত
    phone: { type: String, required: true },           // ব্যক্তিগত
  },
  { timestamps: true }
);

export const Order = mongoose.model('Order', OrderSchema);