/** The email to open once these leave the list: the next one down, else the one above, else null. */
export function emailAfter(rows, currentId, gone) {
  const left = new Set(gone);
  const at = rows.findIndex((e) => e.id === currentId);
  const free = (e) => e.id !== currentId && !left.has(e.id);
  return (rows.slice(at + 1).find(free) || rows.slice(0, Math.max(at, 0)).reverse().find(free))?.id ?? null;
}

// Display only. Keep the original text for reply editing, search and exports.
export function emailText(text) {
  const lines = [];
  let gap = false;
  for (const line of (text || '').split(/\r\n?|\n/)) {
    if (/^[\s\u200B\u2060]*$/.test(line)) {
      gap = lines.length > 0;
      continue;
    }
    if (gap) lines.push('');
    gap = false;
    lines.push(line);
  }
  return lines.join('\n');
}

export function replyMailbox(email, accounts, saved) {
  const addresses = accounts.map(a => a.address);
  if (saved) return addresses.includes(saved) ? saved : '';
  // Following up on something you sent: it goes from the address that sent it (F-444).
  const matched = [email.direction === 'out' && email.from_address, email.mailbox, email.received_by].map(v => (v || '').toLowerCase()).find(v => addresses.includes(v));
  return matched || (addresses.length === 1 ? addresses[0] : '');
}

export function targetName({ name, postcode }) {
  const label = name?.trim() || '';
  return [label, postcode && !label.toLowerCase().includes(postcode.toLowerCase()) && postcode]
    .filter(Boolean).join(' · ') || 'Unnamed listing';
}
