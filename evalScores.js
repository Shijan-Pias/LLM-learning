import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { retrieve } from './retrieve.js';
import { EVAL } from './evalQuestions.js';

await connectDB();

const rows = [];
for (const item of EVAL) {
  const [top] = await retrieve(item.q, { limit: 1 });
  rows.push({ ...item, score: top ? top.score : 0, chunk: top?.chunkIndex });
}

rows.sort((a, b) => b.score - a.score);

console.log('\nscore  | আছে? | chunk | প্রশ্ন');
for (const r of rows) {
  console.log(
    r.score.toFixed(3),
    '|',
    r.answerable ? 'হ্যাঁ ' : 'না  ',
    '|',
    String(r.chunk ?? '-').padEnd(4),
    '|',
    r.q
  );
}

const yes = rows.filter((r) => r.answerable).map((r) => r.score);
const no = rows.filter((r) => !r.answerable).map((r) => r.score);

console.log('\nনথিতে আছে  → সর্বনিম্ন:', Math.min(...yes).toFixed(3), '| সর্বোচ্চ:', Math.max(...yes).toFixed(3));
console.log('নথিতে নেই  → সর্বনিম্ন:', Math.min(...no).toFixed(3), '| সর্বোচ্চ:', Math.max(...no).toFixed(3));

console.log('\nসীমা  | ভুল প্রত্যাখ্যান | ভুল গ্রহণ | মোট ভুল');
const lo = Math.floor(Math.min(...yes, ...no) * 100);
const hi = Math.ceil(Math.max(...yes, ...no) * 100);
for (let p = lo; p <= hi; p++) {
  const t = p / 100;
  const falseReject = yes.filter((s) => s < t).length;
  const falseAccept = no.filter((s) => s >= t).length;
  console.log(t.toFixed(2), ' |', String(falseReject).padEnd(16), '|', String(falseAccept).padEnd(9), '|', falseReject + falseAccept);
}

await mongoose.disconnect();