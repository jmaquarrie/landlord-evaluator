// Shared floating tooltip for every Recharts chart, matching .panel-pop in light and dark modes.
export function ChartTooltip({ active, payload, label, formatter, labelFormatter }) {
  if (!active || !payload?.length) return null;
  const heading = labelFormatter ? labelFormatter(label, payload) : label;
  return (
    <div className="panel-pop min-w-[140px] max-w-[260px] px-3 py-2 text-xs leading-snug text-ink">
      {heading !== undefined && heading !== null && heading !== '' && (
        <div className="mb-1.5 border-b border-line pb-1 font-semibold text-ink">{heading}</div>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const rawName = entry?.name ?? entry?.dataKey ?? '';
          const rawValue = entry?.value;
          const formatted = formatter ? formatter(rawValue, rawName, entry, idx, payload) : rawValue;
          const [displayVal, displayName] = Array.isArray(formatted) ? formatted : [formatted, rawName];
          const color = entry?.color || entry?.fill || entry?.stroke || entry?.payload?.fill;
          return (
            <div key={`${entry?.dataKey ?? rawName}-${idx}`} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-muted">
                {color && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{displayName}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-ink">{displayVal ?? '—'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
