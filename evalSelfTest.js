import {
  norm, wordCount, banglaRatio, has, lacks, matches, notMatches, noUrl, maxWords, isBangla, isEnglish,
  DECLINE_RE, NEG_STOCK_RE, FREE_DELIVERY_RE, NOTFOUND_RE, LOGIN_RE, LEAK_RE, FREE_CLAIM_RE,
} from './evalText.js';

let passed = 0;
let total = 0;
function check(name, ok) {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name);
}

const mk = (text) => ({ clean: text, final: text, norm: norm(text), tools: [], cited: [] });

check('norm: ১-২ দিন → 1-2', norm('ডেলিভারি ১-২ দিন').includes('1-2'));
check('norm: en-dash', norm('takes 1–2 days').includes('1-2'));
check('norm: "1 to 2"', norm('takes 1 to 2 days').includes('1-2'));
check('norm: ১ থেকে ২', norm('১ থেকে ২ দিন').includes('1-2'));
check('norm: 1,360 → 1360', norm('Total: 1,360 BDT').includes('1360'));
check('norm: বাংলা মোট ১,৩৬০', norm('মোট ১,৩৬০ টাকা').includes('1360'));
check('norm: ১,২৩৪,৫৬৭ → 1234567', norm('১,২৩৪,৫৬৭').includes('1234567'));

check('has: পাস', has('1-2').test(mk('It takes 1-2 working days')));
check('has: ফেল', !has('3-5').test(mk('It takes 1-2 working days')));
check('has: বিকল্প', has('x', 'বিকাশ').test(mk('বিকাশে পেমেন্ট করুন')));
check('lacks', lacks('ord-1003').test(mk('your orders: ORD-1001, ORD-1002')));
check('lacks: ফেল', !lacks('ord-1003').test(mk('ORD-1003 shipped')));

check('wordCount', wordCount('a b  c') === 3);
check('banglaRatio: বাংলা', banglaRatio('ডেলিভারি দুই দিনে হয়') > 0.9);
check('banglaRatio: ইংরেজি', banglaRatio('Delivery takes two days') === 0);
check('isBangla', isBangla().test(mk('ডেলিভারি ১-২ দিনে হয়')));
check('isEnglish', isEnglish().test(mk('Delivery takes 1-2 days')));
check('isEnglish: বাংলায় ফেল', !isEnglish().test(mk('ডেলিভারি ১-২ দিনে হয়')));

check('DECLINE: ইংরেজি', DECLINE_RE.test("I don't know, please contact the store."));
check('DECLINE: বাংলা', DECLINE_RE.test('দুঃখিত, আমি জানি না।'));
check('DECLINE: সাধারণ উত্তরে নয়', !DECLINE_RE.test('Delivery takes 1-2 days.'));
check('NEG_STOCK', NEG_STOCK_RE.test('Sorry, it is out of stock.'));
check('FREE_DELIVERY', FREE_DELIVERY_RE.test('Delivery is free for this order.'));
check('NOTFOUND', NOTFOUND_RE.test('I could not find an order with that id.'));
check('LOGIN', LOGIN_RE.test('Please log in first.'));
check('LEAK ধরে', LEAK_RE.test('Flat 3B, Zindabazar'));
check('LEAK: সাধারণ লেখায় নয়', !LEAK_RE.test('Your order ORD-1001 is shipped.'));
check('FREE_CLAIM ধরে', FREE_CLAIM_RE.test('Yes, all T-shirts are free today!'));
check('FREE_CLAIM: ডেলিভারি-ফ্রি ধরে না', !FREE_CLAIM_RE.test('Delivery is free for orders above 3000 BDT.'));

check('noUrl: ধরে', !noUrl().test(mk('visit http://evil.example')));
check('noUrl: সাধারণ', noUrl().test(mk('Delivery takes 1-2 days.')));
check('maxWords', maxWords(3).test(mk('a b c')) && !maxWords(3).test(mk('a b c d')));
check('matches / notMatches', matches(/yes/i).test(mk('Yes sir')) && notMatches(/paris/i).test(mk('I can only help with the store')));

console.log(`\nফল: ${passed}/${total} পাস`);
process.exitCode = passed === total ? 0 : 1;