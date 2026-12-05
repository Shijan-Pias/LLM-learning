export function chunkText(text, { maxChars = 500, overlap = 80 } = {}) {
  if (overlap >= maxChars) {
    throw new Error('overlap must be smaller than maxChars');
  }

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';

  for (const p of paragraphs) {
    if (!current) {
      current = p;
    } else if ((current + '\n\n' + p).length <= maxChars) {
      current = current + '\n\n' + p;
    } else {
      chunks.push(current);
      current = p;
    }

    // একটা অনুচ্ছেদই খুব বড় হলে কেটে ফেলো, কিছুটা overlap রেখে
    while (current.length > maxChars) {
      chunks.push(current.slice(0, maxChars));
      current = current.slice(maxChars - overlap);
    }
  }

  if (current) chunks.push(current);
  return chunks;
}