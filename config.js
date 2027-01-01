import 'dotenv/config';

const flag = (name) => process.env[name] === '1';
const list = (name) =>
  (process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(process.env.PORT) || 3000,
  demoMode: flag('DEMO_MODE'),
  enableAdmin: flag('ENABLE_ADMIN'),
  devLogin: !isProd && flag('ALLOW_DEV_LOGIN'),
  allowedOrigins: list('ALLOWED_ORIGINS'),
  dailyChatCap: Number(process.env.DAILY_CHAT_CAP) || 300,
};

export function assertConfig() {
  const problems = [];

  for (const k of ['GROQ_API_KEY', 'MONGODB_URI', 'AUTH_SECRET']) {
    if (!process.env[k]) problems.push(`${k} সেট নেই`);
  }
  if ((process.env.AUTH_SECRET ?? '').length < 32) {
    problems.push('AUTH_SECRET কমপক্ষে ৩২ অক্ষরের হতে হবে');
  }
  if (config.enableAdmin && (process.env.ADMIN_KEY ?? '').length < 24) {
    problems.push('ENABLE_ADMIN=1 কিন্তু ADMIN_KEY নেই বা ছোট');
  }
  if (isProd && config.allowedOrigins.length === 0) {
    problems.push('production-এ ALLOWED_ORIGINS দরকার (frontend-এর ঠিকানা)');
  }
  if (isProd && config.allowedOrigins.includes('*')) {
    problems.push('ALLOWED_ORIGINS-এ * চলবে না');
  }
  if (isProd && process.env.ALLOW_DEV_LOGIN === '1') {
    problems.push('production-এ ALLOW_DEV_LOGIN থাকবে না (বাদ দাও)');
  }
  return problems;
}