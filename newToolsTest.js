import { runTool } from './tools.js';

const cases = [
  ['delivery: Dhaka', 'get_delivery_estimate', { city: 'Dhaka' }],
  ['delivery: Sylhet', 'get_delivery_estimate', { city: 'Sylhet' }],
  ['delivery: বড় অর্ডার (3500)', 'get_delivery_estimate', { city: 'Sylhet', order_total_bdt: 3500 }],
  ['delivery: ঠিক 3000', 'get_delivery_estimate', { city: 'Sylhet', order_total_bdt: 3000 }],
  ['delivery: city নেই', 'get_delivery_estimate', {}],
  ['calc: ২টা × 620 + ডেলিভারি 120', 'calculate_total', { items: [{ name: 'Coffee Tee', unit_price_bdt: 620, qty: 2 }], delivery_charge_bdt: 120 }],
  ['calc: ডেলিভারি ছাড়া', 'calculate_total', { items: [{ name: 'A', unit_price_bdt: 450, qty: 1 }, { name: 'B', unit_price_bdt: 650, qty: 3 }] }],
  ['calc: ভুল (qty 0)', 'calculate_total', { items: [{ name: 'A', unit_price_bdt: 450, qty: 0 }] }],
  ['calc: ভুল (খালি তালিকা)', 'calculate_total', { items: [] }],
  ['calc: বাড়তি ঘর', 'calculate_total', { items: [{ name: 'A', unit_price_bdt: 450, qty: 1, discount: 100 }] }],
];

for (const [label, name, args] of cases) {
  const out = await runTool(name, JSON.stringify(args), {});
  console.log(`\n# ${label}\n→`, JSON.stringify(out));
}