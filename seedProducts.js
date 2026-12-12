import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { Product } from './models/Product.js';

const v = (S, M, L, XL) => [
  { size: 'S', stock: S },
  { size: 'M', stock: M },
  { size: 'L', stock: L },
  { size: 'XL', stock: XL },
];

// নমুনা ডেটা (বানানো)। নিজের store-এর আসল পণ্য থাকলে সেটা দিয়ে বদলাও।
const PRODUCTS = [
  { name: 'Hello World Retro Tee', color: 'black', priceBdt: 650, costBdt: 320, tags: ['programmer', 'retro'], variants: v(5, 8, 3, 0) },
  { name: 'Debug Mode Tee', color: 'orange', priceBdt: 600, costBdt: 300, tags: ['programmer', 'funny'], variants: v(2, 4, 0, 1) },
  { name: 'Binary Heart Tee', color: 'white', priceBdt: 700, costBdt: 350, tags: ['programmer', 'minimal'], variants: v(3, 6, 6, 2) },
  { name: 'Plain Cotton Tee', color: 'black', priceBdt: 450, costBdt: 220, tags: ['plain', 'basic'], variants: v(10, 12, 9, 4) },
  { name: 'Plain Cotton Tee', color: 'white', priceBdt: 450, costBdt: 220, tags: ['plain', 'basic'], variants: v(8, 10, 7, 0) },
  { name: 'Dhaka Skyline Tee', color: 'navy', priceBdt: 750, costBdt: 380, tags: ['city', 'dhaka'], variants: v(0, 3, 5, 2) },
  { name: 'Coffee Over Code Tee', color: 'grey', priceBdt: 620, costBdt: 310, tags: ['programmer', 'coffee'], variants: v(4, 4, 4, 4) },
  { name: 'Full Stack Ninja Tee', color: 'black', priceBdt: 800, costBdt: 400, tags: ['programmer', 'ninja'], variants: v(0, 0, 0, 0) },
];

await connectDB();
await Product.deleteMany({});
const created = await Product.insertMany(PRODUCTS);
console.log(`${created.length} products inserted`);
await mongoose.disconnect();