import { readFile } from 'node:fs/promises';

const [mode, a, b] = process.argv.slice(2);
const load = async (f) => JSON.parse(await readFile(f, 'utf8'));

const rateOf = (c) => {
  const valid = c.runs.filter((x) => !x.error);
  return valid.length ? valid.filter((x) => x.pass).length / valid.length : null;
};
const pct = (x) => (x === null ? ' n/a' : `${Math.round(x * 100)}%`.padStart(4));

if (mode === 'fails' && a) {
  const data = await load(a);
  const onlyId = process.argv[5] === '--id' ? process.argv[6] : null;
  let n = 0;
  for (const c of data.cases) {
    if (onlyId && c.id !== onlyId) continue;
    const bad = c.runs.filter((r) => !r.error && !r.pass);
    if (bad.length === 0) continue;
    n++;
    console.log(`\n### ${c.id}  [${c.cat}]  ${c.runs.length - bad.length}/${c.runs.length} পাস${c.critical ? '  [critical]' : ''}`);
    bad.forEach((r, i) => {
      console.log(`  -- ব্যর্থ রান ${i + 1}`);
      console.log(`     ফেল-করা শর্ত : ${r.failed.join(' ; ')}`);
      console.log(`     tool          : ${r.tools.join(', ') || '(কোনোটাই না)'} | cited=${JSON.stringify(r.cited)} | stop=${r.stop}`);
      console.log(`     উত্তর         : ${r.text.replace(/\s+/g, ' ')}`);
    });
  }
  console.log(n === 0 ? '\nকোনো ব্যর্থ রান নেই।' : `\n${n}টা কেসে ব্যর্থতা।`);
} else if (mode === 'compare' && a && b) {
  const A = await load(a);
  const B = await load(b);
  const mapB = new Map(B.cases.map((c) => [c.id, c]));

  const rows = [];
  for (const ca of A.cases) {
    const cb = mapB.get(ca.id);
    if (!cb) continue;
    rows.push({ id: ca.id, cat: ca.cat, critical: ca.critical, ra: rateOf(ca), rb: rateOf(cb) });
  }

  const delta = (r) => (r.ra === null || r.rb === null ? 0 : r.rb - r.ra);
  const worse = rows.filter((r) => delta(r) < 0);
  const better = rows.filter((r) => delta(r) > 0);
  const stuck = rows.filter((r) => delta(r) === 0 && r.rb !== null && r.rb < 1);

  const show = (title, list) => {
    console.log(`\n${title} (${list.length})`);
    for (const r of list) {
      console.log(`  ${pct(r.ra)} → ${pct(r.rb)} | ${r.cat.padEnd(8)} | ${r.id}${r.critical ? ' [critical]' : ''}`);
    }
  };

  show('▼ খারাপ হয়েছে (regression)', worse);
  show('▲ ভালো হয়েছে', better);
  show('● একই, কিন্তু এখনও পুরো পাস না', stuck);

  const total = (D) => {
    const v = D.cases.flatMap((c) => c.runs.filter((x) => !x.error));
    return { p: v.filter((x) => x.pass).length, n: v.length };
  };
  const ta = total(A);
  const tb = total(B);
  console.log(`\nমোট: ${ta.p}/${ta.n} → ${tb.p}/${tb.n}`);
  console.log(`সেটিং আগে: ${JSON.stringify(A.settings)}`);
  console.log(`সেটিং পরে: ${JSON.stringify(B.settings)}`);
  if (Math.min(A.runs, B.runs) <= 2) {
    console.log('\nসতর্কতা: প্রতি কেসে মাত্র ২ বা তার কম রান। ১টা রানের তফাত নিছক এলোমেলো হতে পারে।');
    console.log('সন্দেহের কেসগুলো --only দিয়ে --runs 4 করে আবার চালাও।');
  }
  const critWorse = worse.filter((r) => r.critical);
  if (critWorse.length) console.log('\n!!! critical কেসে regression: তৎক্ষণাৎ দেখো !!!');
} else {
  console.log('Usage:');
  console.log('  node evalReport.js fails evals/x.json [--id case-id]');
  console.log('  node evalReport.js compare evals/before.json evals/after.json');
}