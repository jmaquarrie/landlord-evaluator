// Text from photos and scanned PDFs, with the free Tesseract OCR engine when it is installed on
// the server (the Docker image installs it; elsewhere: apt install tesseract-ocr poppler-utils).
// Without it, photos and scans stay unsearchable and nothing breaks.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const TESSERACT = () => process.env.OCR_COMMAND || 'tesseract';
const PDFTOPPM = () => process.env.PDFTOPPM_COMMAND || 'pdftoppm';
let available = null;

export async function ocrAvailable() {
  if (available === null) {
    try {
      await run(TESSERACT(), ['--version'], { timeout: 10000 });
      available = true;
    } catch {
      available = false;
    }
  }
  return available;
}

export const IMAGE = /^image\/(png|jpe?g|tiff|bmp|webp|gif)$/i;

export async function ocrImage(file, { language = 'eng' } = {}) {
  const { stdout } = await run(TESSERACT(), [file, 'stdout', '-l', language], { timeout: 120000, maxBuffer: 20 * 1024 * 1024 });
  return stdout.replace(/[ \t]+\n/g, '\n').trim();
}

/** Renders the first pages of a PDF to images, then reads each one. */
export async function ocrPdf(file, { language = 'eng', maxPages = 10 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ocr-'));
  try {
    await run(PDFTOPPM(), ['-r', '200', '-png', '-l', String(maxPages), file, path.join(dir, 'p')], { timeout: 180000 });
    const pages = (await readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    const out = [];
    for (const p of pages) out.push(await ocrImage(path.join(dir, p), { language }));
    return out.join('\n\f\n').trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
