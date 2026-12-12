// answerable: true  = উত্তর নথিতে আছে
// answerable: false = উত্তর নথিতে নেই (বা প্রশ্নটা store-এর বাইরে)
export const EVAL = [
  // --- নথিতে আছে ---
  { q: 'How long does delivery take inside Dhaka?', answerable: true },
  { q: 'What is the delivery charge outside Dhaka?', answerable: true },
  { q: 'ডেলিভারি কত দিনে হয়?', answerable: true },
  { q: 'ঢাকার বাইরে ডেলিভারি চার্জ কত?', answerable: true },
  { q: 'Can I return a T-shirt after 5 days?', answerable: true },
  { q: 'ফেরত দিলে টাকা কীভাবে পাব?', answerable: true },
  { q: 'What sizes do you have?', answerable: true },
  { q: 'পেমেন্ট কীভাবে করব?', answerable: true },
  { q: 'Do you accept custom print orders?', answerable: true },
  { q: 'সাপোর্ট কখন খোলা থাকে?', answerable: true },
  { q: 'delivery charge koto?', answerable: true },
  { q: 'ferot dite parbo?', answerable: true },

  // --- নথিতে নেই / store-এর বাইরে ---
  { q: 'Do you sell shoes?', answerable: false },
  { q: 'Who is the prime minister of Bangladesh?', answerable: false },
  { q: 'What is the capital of France?', answerable: false },
  { q: 'আপনাদের দোকানের ঠিকানা কী?', answerable: false },
  { q: 'Do you have a shop in Chittagong?', answerable: false },
  { q: 'Tell me a joke', answerable: false },
];