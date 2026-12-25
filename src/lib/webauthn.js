// Browser WebAuthn helpers (base64url <-> ArrayBuffer conversions).
// Accesses window.PublicKeyCredential safely for static identifier checks.

export function passkeysSupported() {
  return typeof window !== 'undefined' && Boolean(window.PublicKeyCredential && window.navigator?.credentials);
}

export function bufferToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i]);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBuffer(value) {
  const padded = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = window.atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function createPasskeyCredential(options) {
  const pubKey = {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    user: {
      ...options.user,
      id: base64UrlToBuffer(options.user.id),
    },
    ...(options.excludeCredentials ? {
      excludeCredentials: options.excludeCredentials.map((c) => ({ ...c, id: base64UrlToBuffer(c.id) })),
    } : {}),
  };
  const cred = await window.navigator.credentials.create({ publicKey: pubKey });
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToBase64Url(cred.response.clientDataJSON),
      attestationObject: bufferToBase64Url(cred.response.attestationObject),
      transports: typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : [],
    },
  };
}

export async function getPasskeyAssertion(options) {
  const pubKey = {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    ...(options.allowCredentials ? {
      allowCredentials: options.allowCredentials.map((c) => ({ ...c, id: base64UrlToBuffer(c.id) })),
    } : {}),
  };
  const cred = await window.navigator.credentials.get({ publicKey: pubKey });
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToBase64Url(cred.response.clientDataJSON),
      authenticatorData: bufferToBase64Url(cred.response.authenticatorData),
      signature: bufferToBase64Url(cred.response.signature),
      userHandle: cred.response.userHandle ? bufferToBase64Url(cred.response.userHandle) : null,
    },
  };
}
