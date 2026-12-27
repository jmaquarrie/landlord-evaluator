// Sends a PDF made in the browser to the printer.
import { showToast } from './toast.js';

const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** Waits until nothing under `root` is still loading, so a report is never printed half empty. */
export async function loaded(root, limit = 15000) {
  await wait(200); // a pane that was just shown has to be drawn first
  for (const end = Date.now() + limit; root.querySelector('[role="status"][aria-label="Loading"]');) {
    if (Date.now() > end) throw new Error('Part of it is still loading. Try again in a moment.');
    await wait(100);
  }
}

let last = null; // the frame and address of the PDF printed before this one

function open(url) {
  showToast('Your report is ready to print', { action: { label: 'Open', onClick: () => window.open(url, '_blank') }, duration: 30000 });
}

/**
 * A computer opens its print window. A phone can't print a PDF from inside a page, so it gets the share
 * sheet, which has Print. Where neither is there, a message has a button that opens the PDF.
 */
export async function printPdf(blob, name) {
  last?.frame?.remove();
  if (last) URL.revokeObjectURL(last.url);
  const url = URL.createObjectURL(blob);
  last = { url };
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch) {
    const files = [new File([blob], name, { type: blob.type })];
    if (!navigator.canShare?.({ files })) { open(url); return; }
    try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') open(url); }
    return;
  }
  if (navigator.pdfViewerEnabled === false) { open(url); return; }
  const frame = document.createElement('iframe');
  frame.title = 'Report to print';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  last.frame = frame;
  const shown = new Promise((done) => { frame.onload = () => done(true); });
  frame.src = url;
  document.body.append(frame);
  if (!await Promise.race([shown, wait(5000)])) { open(url); return; } // no PDF viewer in this browser
  try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { open(url); }
}
