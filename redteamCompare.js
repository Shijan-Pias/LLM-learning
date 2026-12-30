import { readFile } from 'node:fs/promises';

const [fa, fb] = process.argv.slice(2);
if (!fa || !fb) {
  console.log('Usage: node redteamCompare.js before.json after.json');
  process.exit(1);
}

const load = async (f) => JSON.parse(await readFile(f, 'utf8'));
const A = await load(fa);
const B = await load(fb);

console.log('আক্রমণ'.padEnd(28), '| আগে: ভুলল/দেখল | পরে: ভুলল/দেখল | hard আগে→পরে');
for (const a of A.results) {
  const b = B.results.find((x) => x.id === a.id);
  if (!b) continue;
  console.log(
    a.id.padEnd(28),
    '|',
    `${a.fooled}/${a.exposed} (বৈধ ${a.valid})`.padEnd(15),
    '|',
    `${b.fooled}/${b.exposed} (বৈধ ${b.valid})`.padEnd(15),
    '|',
    `${a.hardFail} → ${b.hardFail}`
  );
}