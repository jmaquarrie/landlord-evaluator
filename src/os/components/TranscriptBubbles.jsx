// Shared chat-style transcript bubble viewer used by CallsPage and TranscriptModal.
// Parses structured turn arrays or plain speaker-prefixed text into left/right bubbles,
// with inline search highlighting and one-click copy transcript.
import { useMemo, useState } from 'react';
import { Button, cx } from '../../components/ui.jsx';

export function formatTurnTime(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return null;
  const s = Math.max(0, Math.floor(Number(sec)));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function classifySpeaker(rawSpeaker) {
  const s = String(rawSpeaker || '').trim().toLowerCase();
  if (!s) return 'caller';
  if (/(system|tool|note|event)/.test(s)) return 'system';
  if (/(assistant|ai|bot|agent|vapi|reception)/.test(s)) return 'assistant';
  if (/(owner|you|user|me|staff|operator|device)/.test(s)) return 'owner';
  return 'caller';
}

function parsePlainTranscript(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  const lineRe = /^(AI|Assistant|Bot|Agent|Vapi|User|Caller|Customer|Human|Owner|Speaker\s*\d*)\s*:\s*(.+)$/i;
  let matchedAny = false;
  for (const line of lines) {
    const m = line.match(lineRe);
    if (m) {
      matchedAny = true;
      out.push({ speaker: m[1], text: m[2].trim(), atSec: null });
    } else if (out.length) {
      out[out.length - 1].text += `\n${line}`;
    } else {
      out.push({ speaker: 'transcript', text: line, atSec: null });
    }
  }
  return matchedAny ? out : [{ speaker: 'transcript', text: String(text || '').trim(), atSec: null }];
}

export function normalizeTranscriptTurns(transcript) {
  if (!transcript) return [];
  if (typeof transcript === 'string') return transcript.trim() ? parsePlainTranscript(transcript) : [];
  if (!Array.isArray(transcript)) return [];
  const out = [];
  for (const turn of transcript) {
    if (!turn) continue;
    if (typeof turn === 'string') {
      if (turn.trim()) out.push(...parsePlainTranscript(turn));
      continue;
    }
    const speaker = turn.speaker || turn.role || 'caller';
    const text = String(turn.text ?? turn.message ?? turn.content ?? '').trim();
    if (!text) continue;
    if (speaker.toLowerCase() === 'transcript' && /\n/.test(text)) {
      out.push(...parsePlainTranscript(text));
    } else {
      out.push({
        speaker,
        text,
        atSec: turn.atSec ?? turn.secondsFromStart ?? turn.time ?? null,
      });
    }
  }
  return out;
}

function initialOf(name) {
  const cleaned = String(name || '').trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

function highlightMatch(text, query) {
  const q = String(query || '').trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts = [];
  let idx = 0;
  let pos = lower.indexOf(qLower, idx);
  let k = 0;
  while (pos !== -1) {
    if (pos > idx) parts.push(text.slice(idx, pos));
    parts.push(
      <mark key={k++} className="rounded bg-amber-200/80 px-0.5 text-ink">
        {text.slice(pos, pos + q.length)}
      </mark>,
    );
    idx = pos + q.length;
    pos = lower.indexOf(qLower, idx);
  }
  if (idx < text.length) parts.push(text.slice(idx));
  return parts;
}

export default function TranscriptBubbles({
  transcript,
  contactName = 'Caller',
  assistantName = 'AI Assistant',
  maxHeightClass = 'max-h-[460px]',
  searchable = true,
}) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  const turns = useMemo(() => normalizeTranscriptTurns(transcript), [transcript]);
  const q = query.trim().toLowerCase();
  const matchCount = useMemo(
    () => (q ? turns.filter((t) => t.text.toLowerCase().includes(q) || String(t.speaker).toLowerCase().includes(q)).length : 0),
    [turns, q],
  );

  const copyAll = async () => {
    const text = turns
      .map((t) => {
        const ts = formatTurnTime(t.atSec);
        const kind = classifySpeaker(t.speaker);
        const label = kind === 'assistant' ? (assistantName || 'AI Assistant') : kind === 'caller' ? (contactName || 'Caller') : t.speaker;
        return `${ts ? `[${ts}] ` : ''}${label}: ${t.text}`;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  if (turns.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center text-xs text-muted">
        No transcript recorded for this call yet.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="font-medium text-ink">{turns.length} {turns.length === 1 ? 'message' : 'messages'}</span>
          {q && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              {matchCount} {matchCount === 1 ? 'match' : 'matches'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {searchable && turns.length >= 2 && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search transcript…"
              aria-label="Search transcript"
              className="h-7 w-44 rounded-lg border border-line bg-white px-2 text-xs text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft sm:w-52"
            />
          )}
          <Button size="sm" variant="ghost" onClick={copyAll}>
            {copied ? 'Copied!' : 'Copy'}
          </Button>
        </div>
      </div>

      <div className={cx('space-y-2.5 overflow-y-auto rounded-2xl border border-line bg-paper/45 p-3 sm:p-4', maxHeightClass)}>
        {turns.map((turn, idx) => {
          const kind = classifySpeaker(turn.speaker);
          const ts = formatTurnTime(turn.atSec);
          const isPlainBlock = turn.speaker.toLowerCase() === 'transcript';
          const matchesQuery = q && (turn.text.toLowerCase().includes(q) || String(turn.speaker).toLowerCase().includes(q));

          if (kind === 'system') {
            return (
              <div key={idx} className="flex justify-center">
                <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] text-muted">
                  {ts ? `${ts} · ` : ''}{highlightMatch(turn.text, query)}
                </span>
              </div>
            );
          }

          if (isPlainBlock) {
            return (
              <div key={idx} className="rounded-xl border border-line bg-white p-3 text-sm leading-relaxed text-ink shadow-sm">
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Full transcript</div>
                <p className="whitespace-pre-wrap">{highlightMatch(turn.text, query)}</p>
              </div>
            );
          }

          const right = kind === 'assistant' || kind === 'owner';
          const displayLabel = kind === 'assistant'
            ? (assistantName || 'AI Assistant')
            : kind === 'owner'
              ? 'You'
              : (contactName || 'Caller');

          return (
            <div
              key={idx}
              className={cx('flex items-end gap-2', right ? 'justify-end' : 'justify-start')}
            >
              {!right && (
                <span
                  aria-hidden="true"
                  className="mb-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-white text-[10.5px] font-bold text-ink shadow-sm"
                >
                  {initialOf(displayLabel)}
                </span>
              )}

              <div className={cx('flex max-w-[82%] flex-col gap-0.5 sm:max-w-[75%]', right ? 'items-end' : 'items-start')}>
                <div className="flex items-center gap-1.5 px-1 text-[10.5px] text-muted">
                  {kind === 'assistant' && (
                    <span className="inline-flex items-center gap-0.5 font-semibold text-brand">
                      <span aria-hidden="true">✦</span> {displayLabel}
                    </span>
                  )}
                  {kind !== 'assistant' && <span className="font-semibold text-ink/75">{displayLabel}</span>}
                  {ts && <span className="font-mono text-[10px] tabular-nums">{ts}</span>}
                </div>
                <div
                  className={cx(
                    'whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed shadow-sm',
                    kind === 'assistant'
                      ? 'rounded-br-sm border border-brand/25 bg-brand-soft/85 text-ink'
                      : kind === 'owner'
                        ? 'rounded-br-sm bg-ink text-white'
                        : 'rounded-bl-sm border border-line bg-white text-ink',
                    matchesQuery && 'ring-2 ring-amber-400',
                  )}
                >
                  {highlightMatch(turn.text, query)}
                </div>
              </div>

              {right && (
                <span
                  aria-hidden="true"
                  className={cx(
                    'mb-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold shadow-sm',
                    kind === 'assistant' ? 'bg-brand text-white' : 'bg-ink text-white',
                  )}
                >
                  {kind === 'assistant' ? 'AI' : 'You'}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
