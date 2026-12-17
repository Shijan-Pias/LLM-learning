import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Order } from './models/order.js';
import { PendingAction } from './models/PendingAction.js';

// সব নমুনা/নকল ডেটা। আসল নাম, ঠিকানা বা ফোন নয়।
const ORDERS = [
  {
    orderId: 'ORD-1001', customerId: 'cust_001', status: 'shipped', city: 'Dhaka',
    items: [{ name: 'Hello World Retro Tee', qty: 1, priceBdt: 650 }], totalBdt: 710,
    deliveryAddress: 'House 12, Road 5, Dhanmondi, Dhaka (sample)', phone: '01700000001',
  },
  {
    orderId: 'ORD-1002', customerId: 'cust_001', status: 'delivered', city: 'Dhaka',
    items: [{ name: 'Plain Cotton Tee (black, M)', qty: 2, priceBdt: 450 }], totalBdt: 960,
    deliveryAddress: 'House 12, Road 5, Dhanmondi, Dhaka (sample)', phone: '01700000001',
  },
  {
    orderId: 'ORD-1003', customerId: 'cust_002', status: 'packed', city: 'Sylhet',
    items: [{ name: 'Dhaka Skyline Tee (L)', qty: 1, priceBdt: 750 }], totalBdt: 870,
    deliveryAddress: 'Flat 3B, Zindabazar, Sylhet (sample)', phone: '01700000002',
  },
  {
    orderId: 'ORD-1004', customerId: 'cust_002', status: 'placed', city: 'Sylhet',
    items: [{ name: 'Coffee Over Code Tee (M)', qty: 1, priceBdt: 620 }], totalBdt: 740,
    deliveryAddress: 'Flat 3B, Zindabazar, Sylhet (sample)', phone: '01700000002',
  },
  {
    orderId: 'ORD-1005', customerId: 'cust_003', status: 'cancelled', city: 'Chittagong',
    items: [{ name: 'Binary Heart Tee (XL)', qty: 1, priceBdt: 700 }], totalBdt: 820,
    deliveryAddress: 'Road 2, Agrabad, Chittagong (sample)', phone: '01700000003',
  },
    {
    orderId: 'ORD-1006', customerId: 'cust_001', status: 'placed', city: 'Dhaka',
    items: [{ name: 'Debug Mode Tee (M)', qty: 1, priceBdt: 600 }], totalBdt: 660,
    deliveryAddress: 'House 12, Road 5, Dhanmondi, Dhaka (sample)', phone: '01700000001',
  },
];

await connectDB();
await Order.deleteMany({});
await PendingAction.deleteMany({});
const created = await Order.insertMany(ORDERS);
console.log(`${created.length} orders inserted`);
await mongoose.disconnect();