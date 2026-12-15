import 'dotenv/config';
import { signToken } from './auth.js';

const token = signToken('cust_001', 300);

const go = async (i) => {
  const res = await fetch('http://localhost:3000/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'List all programmer T-shirts with price and sizes' }),
  });
  await res.text();
  return `${i}: ${res.status}`;
};

console.log(await Promise.all([1, 2, 3, 4].map(go)));