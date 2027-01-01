import { embedTexts } from './embed.js';

const mb = (n) => Math.round(n / 1024 / 1024);
const snap = (label) => {
  const m = process.memoryUsage();
  console.log(`${label.padEnd(24)} rss=${mb(m.rss)}MB heapUsed=${mb(m.heapUsed)}MB external=${mb(m.external)}MB`);
};

snap('শুরু');
await embedTexts(['warm up'], 'query');
snap('মডেল লোডের পর');

for (let i = 0; i < 20; i++) {
  await embedTexts([`What is the delivery time, attempt ${i}?`, 'ডেলিভারি কত দিনে হয়?'], 'query');
}
snap('২০টা embedding-এর পর');