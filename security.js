// নিরাপত্তা-ঘটনার লগ: কখনও ব্যবহারকারীর লেখা বা ব্যক্তিগত তথ্য নয়
export function logSecurity(event, details = {}) {
  console.warn('[security]', JSON.stringify({ event, ...details }));
}