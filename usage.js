import mongoose from 'mongoose';

const UsageSchema = new mongoose.Schema({
  day: { type: String, required: true, unique: true },
  chats: { type: Number, default: 0 },
});
const Usage = mongoose.models.Usage ?? mongoose.model('Usage', UsageSchema);

// আজকের গণনা ১ বাড়ায়; সীমার মধ্যে থাকলে true (দিন = UTC, বাংলাদেশে সকাল ৬টায় বদলায়)
export async function takeDailySlot(cap) {
  const day = new Date().toISOString().slice(0, 10);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const doc = await Usage.findOneAndUpdate(
        { day },
        { $inc: { chats: 1 } },
        { upsert: true, new: true }
      ).lean();
      return doc.chats <= cap;
    } catch (err) {
      if (err.code !== 11000 || attempt === 1) throw err; // একই সময়ে প্রথম upsert-এর দৌড়
    }
  }
  return false;
}