// The deal score ring, and what went into it (F-470).
import { CHART, SERIES } from '../lib/chartColours.js';
import { Info } from './Info.jsx';
import { cx } from './ui.jsx';

export function ScoreRing({ score, needsAppraisal, overlaid = false, large = false }) {
  const numeric = Number.isFinite(Number(score)) ? Math.max(0, Math.min(100, Number(score))) : 0;
  const r = 13;
  const circ = 2 * Math.PI * r;
  const offset = needsAppraisal ? circ : circ * (1 - numeric / 100);
  const strokeColor = needsAppraisal
    ? SERIES[8]
    : numeric >= 70
      ? '#059669'
      : numeric >= 50
        ? 'rgb(var(--brand))'
        : '#E11D48';
  const textColor = needsAppraisal
    ? 'text-muted'
    : numeric >= 70
      ? 'text-emerald-700'
      : numeric >= 50
        ? 'text-brand'
        : 'text-rose-700';

  return (
    <span
      title={large ? undefined : needsAppraisal ? 'Needs appraisal' : `Deal score ${numeric}/100`}
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center rounded-full',
        large ? 'h-14 w-14' : 'h-8 w-8',
        overlaid ? 'bg-surface/95 shadow-sm ring-1 ring-black/5 backdrop-blur-[2px]' : 'bg-surface',
      )}
    >
      <svg viewBox="0 0 32 32" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="16" cy="16" r={r} fill="none" stroke={CHART.grid} strokeWidth="3" />
        <circle
          cx="16"
          cy="16"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={cx('absolute font-semibold leading-none tabular-nums', large ? 'text-base' : 'text-2xs', textColor)}>
        {needsAppraisal ? '—' : Math.round(numeric)}
      </span>
    </span>
  );
}

function Parts({ title, sign, parts }) {
  if (!parts.length) return null;
  return (
    <div>
      <div className="font-semibold">{title}</div>
      <ul className="mt-1 space-y-1.5">
        {parts.map((p) => (
          <li key={p.id} className="flex gap-2">
            <span aria-hidden="true" className="w-2 shrink-0 text-center font-semibold">{sign}</span>
            <span className="min-w-0 flex-1"><span className="font-medium">{p.label}</span><span className="block text-white/75">{p.detail}</span></span>
            <span className="shrink-0 tabular-nums text-white/90">{Math.round(p.points)} of {p.max}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The ring on a deal's page. Hover, focus or tap shows what helps the score and what holds it back. */
export function DealScore({ score, parts, needsAppraisal }) {
  return (
    <Info width={310} label={needsAppraisal ? 'Deal score: not worked out yet' : `Deal score ${score} out of 100. Show what it is made of`}
      trigger={<ScoreRing score={score} needsAppraisal={needsAppraisal} large />}>
      {needsAppraisal ? 'No score yet. Finish the deal inputs and it is worked out for you.' : (
        <div className="space-y-2.5">
          <div className="text-sm font-semibold">Deal score {score} out of 100</div>
          <Parts title="Positive" sign="✓" parts={parts.filter((p) => p.good)} />
          <Parts title="Negative" sign="✕" parts={parts.filter((p) => !p.good)} />
        </div>
      )}
    </Info>
  );
}
