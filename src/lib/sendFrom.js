/**
 * The accounts a recipe email can go from. Older recipes hold a name ("personal", "work"), which
 * means the account with that name in Settings › Email, or the default when none has it.
 */
export function sendFromChoices(accounts, saved) {
  const want = String(saved || '').trim().toLowerCase();
  const found = accounts.find((a) => a.address.toLowerCase() === want || (want && a.label?.trim().toLowerCase() === want));
  const options = [{ value: '', label: accounts.length ? `Default · ${accounts[0].address}` : 'Default account' },
    ...accounts.map((a) => ({ value: a.address, label: a.label ? `${a.label} · ${a.address}` : a.address }))];
  if (!found && want.includes('@')) options.push({ value: want, label: accounts.length ? `${want} (not in Settings)` : want });
  return { selected: found?.address || (want.includes('@') ? want : ''), options };
}
