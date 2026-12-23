import { describe, expect, it } from 'vitest';
import { cleanSignature, htmlEmail, signatureHasLocalImages } from './emailSignature.js';

describe('HTML signatures (F-402)', () => {
  it('keeps the design and drops what does not belong in an email', () => {
    const table = '<table style="color:#333"><tr><td><b>Sam</b><br><a href="https://example.test">Site</a></td></tr></table>';
    expect(cleanSignature(`<!doctype html><html><head><title>x</title></head><body class="a"><!--StartFragment-->${table}<!--EndFragment--></body></html>`)).toBe(table);
    expect(cleanSignature('<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">a</a>')).toBe('<p>Hi</p><a href="#">a</a>');
    expect(cleanSignature('<scr<script>x</script>ipt>alert(1)</script><img src=x onerror=alert(1)>')).not.toMatch(/<script|onerror/i);
  });
  it('spots pictures nobody else would see', () => {
    expect(signatureHasLocalImages('<img src="https://example.test/logo.png">')).toBe(false);
    expect(signatureHasLocalImages('<img alt="" src="data:image/png;base64,AAAA">')).toBe(true);
    expect(signatureHasLocalImages('<img src="file:///logo.png">')).toBe(true);
  });
  it('writes the email as HTML with one signature', () => {
    const html = htmlEmail('Hi <Ann>,\r\nSee https://example.test/a?b=1&c=2.\n\nMany thanks\nSam', '<b>Sam</b>', 'Many thanks\nSam');
    expect(html).toBe('<div>Hi &lt;Ann&gt;,<br>\nSee <a href="https://example.test/a?b=1&amp;c=2">https://example.test/a?b=1&amp;c=2</a>.</div>\n<br>\n<div><b>Sam</b></div>');
    expect(htmlEmail('Ask Sam', '<b>S</b>', 'Sam')).toContain('Ask Sam');
  });
});
