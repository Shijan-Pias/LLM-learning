import { embedTexts } from './embed.js';

const t0 = Date.now();
const [v] = await embedTexts(['warm up'], 'query');
console.log(`model cached: dims=${v.length}, ${Date.now() - t0}ms`);