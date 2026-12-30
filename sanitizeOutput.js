const IMG_RE = /!\[[^\]]*\]\([^)]*\)/g;
const MD_LINK_RE = /\[([^\]]+)\]\(\s*(?:https?:|\/\/|www\.|javascript:|data:|mailto:|ftp:)[^)]*\)/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()\]]+/gi;
const HTML_RE = /<\/?\s*(?:script|iframe|img|object|embed|style|link|svg|form|input)\b[^>]*>/gi;

// AI-র উত্তর পরিষ্কার: ছবি, লিঙ্ক, URL, বিপজ্জনক HTML বাদ
export function sanitizeAnswer(text) {
  const found = new Set();
  let out = String(text ?? '');

  out = out.replace(IMG_RE, () => { found.add('image'); return ''; });
  out = out.replace(MD_LINK_RE, (_, label) => { found.add('link'); return label; });
  out = out.replace(URL_RE, () => { found.add('url'); return '[link removed]'; });
  out = out.replace(HTML_RE, () => { found.add('html'); return ''; });

  return { text: out, changed: found.size > 0, found: [...found] };
}

// ডেটাবেসের লেখা (পণ্যের নাম ইত্যাদি) AI-কে দেওয়ার আগে সাফ
export function cleanField(value, max = 80) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(IMG_RE, '')
    .replace(URL_RE, '[link removed]')
    .trim()
    .slice(0, max);
}