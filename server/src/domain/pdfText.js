// Words for a PDF drawn with its built-in fonts, which hold western letters only.

/** @returns {{ text: (s) => string, wrap: (s, width, size?, font?) => string[] }} */
export function pdfText(regular) {
  const known = new Set(regular.getCharacterSet());
  // Drop accents first, then mark anything else.
  const text = (s) => [...String(s ?? '').replace(/\s+/g, ' ')].map((c) => {
    if (known.has(c.codePointAt(0))) return c;
    const base = c.normalize('NFD')[0];
    return known.has(base.codePointAt(0)) ? base : '?';
  }).join('');
  const wrap = (s, width, size = 8, font = regular) => {
    const lines = [''];
    for (let word of text(s).split(' ')) {
      const fits = (t) => font.widthOfTextAtSize(t, size) <= width;
      if (lines.at(-1) && fits(`${lines.at(-1)} ${word}`)) { lines[lines.length - 1] += ` ${word}`; continue; }
      if (lines.at(-1)) lines.push('');
      while (!fits(word) && word.length > 1) {
        let n = word.length;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        lines[lines.length - 1] = word.slice(0, n);
        lines.push('');
        word = word.slice(n);
      }
      lines[lines.length - 1] = word;
    }
    return lines;
  };
  return { text, wrap };
}
