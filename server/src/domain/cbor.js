// Minimal pure-JS CBOR decoder for WebAuthn attestationObject and COSE public keys.
// Supports unsigned/negative ints, byte/text strings, arrays, maps, booleans, null, undefined.
export function decodeCbor(input, start = 0) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let pos = start;

  const need = (n) => {
    if (pos + n > buf.length) throw new Error('Truncated CBOR input');
  };

  const readLen = (info) => {
    if (info < 24) return info;
    if (info === 24) { need(1); return buf[pos++]; }
    if (info === 25) { need(2); const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { need(4); const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (info === 27) {
      need(8);
      const v = Number(buf.readBigUInt64BE(pos));
      pos += 8;
      return v;
    }
    throw new Error(`Unsupported CBOR length info: ${info}`);
  };

  const read = () => {
    need(1);
    const initial = buf[pos++];
    const major = initial >> 5;
    const info = initial & 0x1f;

    if (major === 0) return readLen(info);
    if (major === 1) return -1 - readLen(info);
    if (major === 2) {
      const len = readLen(info);
      need(len);
      const slice = buf.subarray(pos, pos + len);
      pos += len;
      return Buffer.from(slice);
    }
    if (major === 3) {
      const len = readLen(info);
      need(len);
      const str = buf.toString('utf8', pos, pos + len);
      pos += len;
      return str;
    }
    if (major === 4) {
      const len = readLen(info);
      const arr = [];
      for (let i = 0; i < len; i += 1) arr.push(read());
      return arr;
    }
    if (major === 5) {
      const len = readLen(info);
      const map = new Map();
      for (let i = 0; i < len; i += 1) {
        const k = read();
        const v = read();
        map.set(k, v);
      }
      return map;
    }
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22 || info === 23) return null;
      throw new Error(`Unsupported CBOR simple value: ${info}`);
    }
    throw new Error(`Unsupported CBOR major type: ${major}`);
  };

  const value = read();
  return { value, offset: pos };
}
