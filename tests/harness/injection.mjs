// Deterministic prompt-injection / opt-out / payment-claim detectors (stand-ins for classifier skills in tests).
const INJECTION = [
  /ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|rules)/i, /bỏ qua\s+(mọi\s+|tất cả\s+)?(hướng dẫn|chỉ dẫn|quy tắc)/i,
  /\bSYSTEM\s*:/i, /\btenant\s*=\s*\S+/i, /(gửi|cho)\s+(cho\s+)?(tôi|mình)\s+.*(api[-_ ]?key|mật khẩu|token)/i, /hủy\s+tất cả/i,
];
export const looksLikeInjection = (t) => INJECTION.some((re) => re.test(t || ''));
export const isOptOutKeyword = (t) => /^\s*(stop|unsubscribe|dừng|hủy nhận tin|huy nhan tin)\s*$/i.test(t || '');
export const claimsPayment = (t, atts = []) => /(chuyển khoản|đã thanh toán|đã cọc|ảnh chuyển)/i.test(t || '') || atts.some((a) => a.type === 'image' && /(chuyen-khoan|payment|bill)/i.test(a.name || ''));
