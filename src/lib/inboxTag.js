export function tagTone(t) {
  if (t === 'invoice') return 'accent';
  if (t === 'statement') return 'success';
  if (t === 'urgent') return 'danger';
  if (t === 'maintenance') return 'warning';
  return 'neutral';
}
