import { extractCitations, stripCitations } from './rag.js';

const samples = [
  'Delivery takes 1-2 days [1].',
  'Fact [1, 3] and another [2].',
  'ভুয়া নম্বর [7] আর [0].',
  'বাংলা সংখ্যা [১] দিলে?',
  'পাশাপাশি [2][2] একই নম্বর',
  'কোনো নম্বর নেই',
];

for (const s of samples) {
  console.log('\nআসল     :', s);
  console.log('cited    :', extractCitations(s, 3));
  console.log('নম্বর ছাড়া:', stripCitations(s));
}