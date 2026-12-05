import { embedTexts, cosine } from './embed.js';

const pairs = [
  ['What is the return policy?', 'Items can be returned within 7 days.'],
  ['What is the return policy?', 'We deliver inside Dhaka in 1-2 days.'],
  ['রিটার্ন পলিসি কী?', '৭ দিনের মধ্যে পণ্য ফেরত দেওয়া যায়।'],
  ['রিটার্ন পলিসি কী?', 'ঢাকার ভেতরে ডেলিভারি ১-২ দিনে হয়।'],
];

const queries = await embedTexts(pairs.map((p) => p[0]), 'query');
const passages = await embedTexts(pairs.map((p) => p[1]), 'passage');

console.log('vector length:', queries[0].length);

pairs.forEach((p, i) => {
  console.log(cosine(queries[i], passages[i]).toFixed(3), '|', p[0], '→', p[1]);
});