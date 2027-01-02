// UK numbers as people type them, in the international form (+44...) that phone and text services need.

export function normalizePhone(phone) {
  if (!phone) return '';
  let s = String(phone).trim().replace(/\(0\)/g, '').replace(/[\s\-().]/g, '');
  if (!s) return '';
  if (s.startsWith('0044')) s = `+44${s.slice(4)}`;
  else if (/^0[12378]\d{8,9}$/.test(s)) s = `+44${s.slice(1)}`;
  else if (/^447\d{9}$/.test(s)) s = `+${s}`;
  return s;
}
