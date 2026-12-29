import { describe, expect, it } from 'vitest';
import { safeUrl } from './safeUrl.js';

describe('safeUrl', () => {
  it('allows valid http and https URLs', () => {
    expect(safeUrl('https://example.co.uk/listing/1')).toBe('https://example.co.uk/listing/1');
    expect(safeUrl('http://example.co.uk/path?a=1')).toBe('http://example.co.uk/path?a=1');
    expect(safeUrl('  https://example.com  ')).toBe('https://example.com/');
  });

  it('supports bare hosts only when allowBareHost is true', () => {
    expect(safeUrl('example.co.uk')).toBeNull();
    expect(safeUrl('example.co.uk', { allowBareHost: true })).toBe('https://example.co.uk/');
    expect(safeUrl('javascript:alert(1)', { allowBareHost: true })).toBeNull();
    expect(safeUrl('//evil.example/path', { allowBareHost: true })).toBeNull();
  });

  it('rejects unsafe schemes, control characters, and blank values', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeUrl('vbscript:msgbox(1)')).toBeNull();
    expect(safeUrl('//evil.example')).toBeNull();
    expect(safeUrl('https://example.com/\nfoo')).toBeNull();
    expect(safeUrl('')).toBeNull();
    expect(safeUrl(null)).toBeNull();
    expect(safeUrl(undefined)).toBeNull();
  });
});
