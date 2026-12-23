// "Ask your documents": text is pulled out of each attachment (PDF, Word, Excel and plain text; photos and
// scanned PDFs through OCR when Tesseract is installed, see ocr.js), indexed with Postgres full-text search, and searched.
// With an AI model set up (ASK_AI_* or STATEMENT_AI_*), a question gets an answer that quotes the
// passages it used; without one, the passages alone come back.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pdfToText } from './statementParser.js';
import { chatJson } from './ai.js';
import { IMAGE, ocrAvailable, ocrImage, ocrPdf } from './ocr.js';
import { officeKind, officeToText } from './officeText.js';
import { setting } from './settings.js';

const TEXT_TYPES = /^(text\/|application\/(json|xml|csv))/;
const MAX_CHARS = 200000;

/** Extract and index one attachment. Never throws: the status says what happened. */
export async function indexAttachment(db, attachmentsDir, att, { ocrNow = true } = {}) {
  let text = null;
  let status = 'no_text';
  try {
    // A folder path, or the storage object (which fetches Drive-only files back first).
    const file = typeof attachmentsDir === 'string' ? path.join(attachmentsDir, att.storage_key) : await attachmentsDir.localFile(att);
    const cfg = (await setting(db, 'ocr')) || {};
    const ocr = cfg.enabled !== false && (await ocrAvailable());
    const opts = { language: cfg.language || 'eng', maxPages: Number(cfg.maxPages) || 10 };
    if (att.mime === 'application/pdf' || /\.pdf$/i.test(att.filename)) {
      text = await pdfToText(await readFile(file));
      status = text.trim() ? 'ok' : 'no_text';
      if (status === 'no_text' && ocr && !ocrNow) {
        status = 'ocr_pending';
      } else if (status === 'no_text' && ocr) {
        text = await ocrPdf(file, opts);
        status = text ? 'ocr' : 'no_text';
      }
    } else if (officeKind(att.filename, att.mime)) {
      text = officeToText(await readFile(file), officeKind(att.filename, att.mime));
      status = text ? 'ok' : 'no_text';
    } else if (IMAGE.test(att.mime || '') || /\.(png|jpe?g|tiff?|webp)$/i.test(att.filename)) {
      if (ocr && !ocrNow) {
        status = 'ocr_pending';
      } else if (ocr) {
        text = await ocrImage(file, opts);
        status = text ? 'ocr' : 'no_text';
      }
    } else if (TEXT_TYPES.test(att.mime || '') || /\.(txt|csv|md|json|eml)$/i.test(att.filename)) {
      text = (await readFile(file, 'utf8')).slice(0, MAX_CHARS);
      status = 'ok';
    }
  } catch {
    status = 'failed';
  }
  text = text ? text.slice(0, MAX_CHARS) : null;
  await db.query(
    `UPDATE attachments SET text_content = $2, text_status = $3,
       search = setweight(to_tsvector('english', coalesce($4, '')), 'A') || to_tsvector('english', coalesce($2, ''))
     WHERE id = $1`,
    [att.id, text, status, `${att.filename} ${(att.tags || []).join(' ')}`],
  );
  return status;
}

export async function reindexAll(db, attachmentsDir, { onlyMissing = true } = {}) {
  // "Missing" includes files with no text yet, so turning OCR on later reads old photos and scans.
  const rows = (await db.query(`SELECT * FROM attachments WHERE storage <> 'link' ${onlyMissing ? "AND (text_status IS NULL OR text_status = 'no_text')" : ''} ORDER BY created_at`)).rows
    .concat(onlyMissing ? (await db.query("SELECT * FROM attachments WHERE text_status = 'ocr_pending'")).rows : []);
  const counts = { ok: 0, ocr: 0, no_text: 0, failed: 0, ocr_pending: 0 };
  for (const a of rows) counts[await indexAttachment(db, attachmentsDir, a)]++;
  return { checked: rows.length, ...counts };
}

/** Passages around the best matches in each document. */
function passages(text, terms, { size = 400, max = 3 } = {}) {
  if (!text) return [];
  const lower = text.toLowerCase();
  const hits = [];
  for (const t of terms) {
    let i = lower.indexOf(t);
    while (i >= 0 && hits.length < 20) { hits.push(i); i = lower.indexOf(t, i + t.length); }
  }
  hits.sort((a, b) => a - b);
  const out = [];
  for (const h of hits) {
    if (out.length && h < out[out.length - 1].end) continue;
    const start = Math.max(0, h - size / 2);
    out.push({ start, end: Math.min(text.length, start + size) });
    if (out.length >= max) break;
  }
  if (!out.length) out.push({ start: 0, end: Math.min(text.length, size) });
  return out.map((p) => `${p.start > 0 ? '…' : ''}${text.slice(p.start, p.end).replace(/\s+/g, ' ').trim()}${p.end < text.length ? '…' : ''}`);
}

const STOP = new Set(['the', 'and', 'for', 'what', 'when', 'where', 'which', 'who', 'how', 'does', 'did', 'are', 'was', 'is', 'our', 'my', 'any', 'with', 'from', 'that', 'this', 'there', 'have', 'has', 'due', 'about']);

/**
 * Search. `allowed(row)` filters out documents the user may not see (members).
 * Returns [{ id, filename, record_type, record_id, tags, rank, passages }].
 */
export async function searchDocuments(db, q, { limit = 10, allowed = null, recordType = null, recordId = null } = {}) {
  const query = String(q || '').trim().slice(0, 300);
  if (!query) return [];
  // Within one record's documents. A property also covers its projects' documents.
  const scoped = Boolean(recordType && recordId);
  const rows = (await db.query(
    `SELECT id, record_type, record_id, filename, tags, created_at, text_content,
            ts_rank(search, websearch_to_tsquery('english', $1)) AS rank
       FROM attachments
      WHERE search @@ websearch_to_tsquery('english', $1)
        AND (NOT $2::boolean OR (record_type = $3 AND record_id = $4)
             OR ($3 = 'property' AND record_type = 'project' AND record_id IN (SELECT id FROM projects WHERE property_id = $4)))
      ORDER BY rank DESC, created_at DESC
      LIMIT 100`,
    [query, scoped, recordType, recordId],
  )).rows;
  const terms = [...new Set(query.toLowerCase().split(/[^a-z0-9£.]+/).filter((t) => t.length > 2 && !STOP.has(t)))];
  const out = [];
  for (const r of rows) {
    if (allowed && !(await allowed(r))) continue;
    out.push({ id: r.id, record_type: r.record_type, record_id: r.record_id, filename: r.filename, tags: r.tags, created_at: r.created_at, rank: Number(r.rank), passages: passages(r.text_content, terms) });
    if (out.length >= limit) break;
  }
  return out;
}

/** Answer a question from the top documents, quoting them. Without AI, returns the passages. */
export async function askDocuments(db, question, { ai = null, fetchImpl, allowed = null, actor = 'owner' } = {}) {
  // websearch syntax treats a question's words as AND; widen to OR for recall.
  const words = String(question || '').toLowerCase().split(/[^a-z0-9£.]+/).filter((t) => t.length > 2 && !STOP.has(t));
  const results = await searchDocuments(db, words.join(' OR ') || question, { limit: 6, allowed });
  if (!ai?.url || !ai?.model || !results.length) {
    return { answer: null, mode: 'search', sources: results, note: results.length ? 'No AI model set up: showing the passages that match.' : 'Nothing in your documents matches.' };
  }
  const context = results.map((r, i) => `[${i + 1}] ${r.filename}\n${r.passages.join('\n')}`).join('\n\n');
  const system = 'You answer questions about a landlord\'s own documents (tenancy agreements, certificates, mortgage offers, insurance). '
    + 'Use only the numbered extracts given. Reply as JSON {"answer": string, "sources": [numbers used]}. '
    + 'If the extracts do not answer the question, say so plainly. Quote dates and amounts exactly.';
  const json = await chatJson({ ai, system, user: `Question: ${String(question).slice(0, 500)}\n\nExtracts:\n${context}`, fetchImpl, db, job: 'ask-documents', actor });
  const used = new Set((Array.isArray(json.sources) ? json.sources : []).map(Number));
  return {
    answer: String(json.answer || '').slice(0, 4000), mode: 'ai',
    sources: results.map((r, i) => ({ ...r, used: used.has(i + 1) })),
  };
}
