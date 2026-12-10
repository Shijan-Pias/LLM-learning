import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Chunk } from './models/Chunk.js';

await connectDB();

const total = await Chunk.countDocuments();
console.log('database:', mongoose.connection.name);
console.log('collection:', Chunk.collection.name);
console.log('chunks:', total);

if (total === 0) {
  console.log('কোনো chunk নেই। আগে node ingest.js চালাও।');
} else {
  const sample = await Chunk.findOne().lean();
  const dims = sample.embedding.length;
  console.log('embedding length:', dims);

  const wrong = await Chunk.countDocuments({
    $expr: { $ne: [{ $size: '$embedding' }, dims] },
  });
  console.log('wrong-length embeddings:', wrong);
}

await mongoose.disconnect();