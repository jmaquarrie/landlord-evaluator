/**
 * True on an iPhone or iPad. Google's file picker runs in a frame that needs Google's own cookies, and
 * every browser there (Chrome included) is built on Safari's engine, which blocks them. So the picker
 * says you are signed out however often you sign in, and NectarOS shows its own list instead (F-453).
 */
export function googlePickerBlocked({ userAgent = '', platform = '', maxTouchPoints = 0 } = globalThis.navigator || {}) {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Mac/.test(platform || userAgent) && maxTouchPoints > 1); // an iPad calls itself a Mac
}
