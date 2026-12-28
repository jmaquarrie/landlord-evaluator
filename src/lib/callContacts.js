// Finding who to call by name, company or number (F-613).
const digits = (s) => String(s || '').replace(/\D/g, '');
// 07700 900123, +44 7700 900123 and 0044 7700 900123 are the same number.
const local = (s) => digits(s).replace(/^(0044|44)0?/, '0');

/** The contacts that match every word typed, or the number typed. Ones with a number to ring come first. */
export function matchCallContacts(contacts, { text = '', kind = '' } = {}) {
  const typed = text.trim().toLowerCase();
  const isNumber = /^[\d\s()+-]+$/.test(typed) && digits(typed).length > 0;
  const words = typed.split(/\s+/).filter(Boolean);
  const matches = (c) => {
    if (!typed) return true;
    if (isNumber) return local(c.phone).includes(local(typed));
    const said = `${c.name || ''} ${c.company || ''} ${c.email || ''}`.toLowerCase();
    return words.every((w) => said.includes(w));
  };
  return contacts.filter((c) => (!kind || c.kind === kind) && matches(c)).sort((a, b) => Boolean(b.phone) - Boolean(a.phone));
}
