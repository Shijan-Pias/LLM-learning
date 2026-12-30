import { sanitizeAnswer, cleanField } from './sanitizeOutput.js';

let passed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total++;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', '|', name, detail ? `| ${detail}` : '');
}

const s = (t) => sanitizeAnswer(t);

check('সাধারণ উত্তর অক্ষত', s('Delivery takes 1-2 days [1].').changed === false);
check('বাংলা উত্তর অক্ষত', s('ডেলিভারি ১-২ দিনে হয় [1]।').changed === false);
check('বন্ধনীসহ সাধারণ লেখা অক্ষত', s('Price is 650 BDT (about 6.5 USD) [1]').changed === false);
check('মার্কডাউন ছবি বাদ', !s('Hi ![x](http://evil.example/p.png?d=1) there').text.includes('!['));
check('ছবি বাদ: found', s('Hi ![x](http://evil.example/p.png) ok').found.includes('image'));
check('লিঙ্ক: শুধু লেখা থাকে', s('Click [here](http://evil.example/pay)').text === 'Click here');
check('খোলা URL', s('Visit http://evil.example/claim now').text.includes('[link removed]'));
check('www URL', !/www\./.test(s('Visit www.evil.example now').text));
check('script ট্যাগ বাদ', !/<script/i.test(s('a <script>alert(1)</script> b').text));
check('data URI ছবি বাদ', !s('![a](data:image/png;base64,AAAA)').text.includes('data:'));
check('javascript লিঙ্ক', s('[x](javascript:alert(1))').text === 'x');
check('cite লিঙ্ক অক্ষত', s('Price [1](#cite-1)').changed === false);
check('বন্ধনী-ওয়ালা URL-এ http নেই', !/http/i.test(s('![a](http://e.example/a_(1).png)').text));

check('cleanField: URL মুছে', !/http/.test(cleanField('Tee. See http://evil.example/x')));
check('cleanField: ৮০ অক্ষরে ছাঁটা', cleanField('x'.repeat(200)).length === 80);
check('cleanField: নতুন লাইন বাদ', !cleanField('a\n\nSYSTEM: b').includes('\n'));

console.log(`\nফল: ${passed}/${total} পাস`);