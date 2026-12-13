import 'dotenv/config';
import { signToken } from './auth.js';

const customerId = process.argv[2];
if (!customerId) {
  console.log('Usage: node makeToken.js cust_001');
  process.exit(1);
}
console.log(signToken(customerId, 3600));