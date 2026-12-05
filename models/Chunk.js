import mongoose from 'mongoose';

const ChunkSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, index: true },
    chunkIndex: { type: Number, required: true },
    text: { type: String, required: true },
    embedding: { type: [Number], required: true },
  },
  { timestamps: true }
);

ChunkSchema.index({ source: 1, chunkIndex: 1 }, { unique: true });

export const Chunk = mongoose.model('Chunk', ChunkSchema);