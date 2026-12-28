// The Google picker lives outside the React modal, in a cross-origin iframe.
export function presentPicker(picker, resolve) {
  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close Google Drive');
  close.textContent = '✕';
  close.className = 'fixed right-3 rounded-full border border-line bg-elevated p-3 text-ink shadow-float';
  close.style.top = 'calc(env(safe-area-inset-top) + 8px)';
  close.style.zIndex = '2147483647';
  close.onclick = () => {
    close.remove();
    picker.setVisible(false);
    picker.dispose?.();
    resolve([]);
  };
  picker.setVisible(true);
  document.body.append(close);
  return () => close.remove();
}
