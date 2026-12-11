import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
import { ingestDocument } from './ingestText.js';

const file = process.argv[2] || 'data/store-faq.md';
const text = await readFile(file, 'utf8');

await connectDB();
console.log(await ingestDocument(file, text));
await mongoose.disconnect();