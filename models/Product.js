import mongoose from 'mongoose';

const VariantSchema = new mongoose.Schema(
  {
    size: { type: String, enum: ['S', 'M', 'L', 'XL'], required: true },
    stock: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const ProductSchema = new mongoose.Schema(
  {
        name: {
      type: String,
      required: true,
      index: true,
      trim: true,
      maxlength: 80,
      validate: {
        validator: (v) => !/https?:\/\/|www\.|\bsystem\s*:|ignore\s+(all|previous)|!\[/i.test(v),
        message: 'Product name looks unsafe',
      },
    },
    color: { type: String, required: true, lowercase: true, trim: true },
    priceBdt: { type: Number, required: true, min: 0 },
    costBdt: { type: Number, required: true, min: 0 }, // অভ্যন্তরীণ, কখনও বাইরে যাবে না
    tags: { type: [String], default: [] },
    variants: { type: [VariantSchema], default: [] },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Product = mongoose.model('Product', ProductSchema);