import { readFile } from 'node:fs/promises';
import { chunkText } from './chunk.js';

const text = await readFile('data/store-faq.md', 'utf8');
const chunks = chunkText(text);

console.log('chunks:', chunks.length);
chunks.forEach((c, i) => {
  console.log(`\n#${i} (${c.length} chars)\n${c}`);
});