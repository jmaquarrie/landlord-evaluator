// Floating bottom bulk-action bar shown whenever one or more rows are ticked in a list.
import { Button, Glyph, IconButton } from '../../components/ui.jsx';

/**
 * @param {{ count: number, actions: { label: string, icon?: string, danger?: boolean, disabled?: boolean, onClick: () => void }[], onClear: () => void, label?: string }} props
 */
export default function BulkBar({ count, actions = [], onClear, label = 'Bulk actions', children }) {
  if (!count) return null;
  return (
    <div
      role="region"
      aria-label={label}
      className="no-print anim-toast panel-pop fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 overflow-x-auto px-3 py-2 max-lg:bottom-20"
    >
      <span className="shrink-0 whitespace-nowrap text-xs font-medium leading-snug tabular-nums text-ink">
        {count} selected
      </span>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-line" />
      <div className="flex items-center gap-1.5">
        {children}
        {actions.filter(Boolean).map((a) => (
          <Button
            key={a.label}
            variant={a.danger ? 'danger' : 'secondary'}
            disabled={a.disabled}
            onClick={a.onClick}
            className="shrink-0 whitespace-nowrap"
          >
            {a.icon && <Glyph name={a.icon} />}
            {a.label}
          </Button>
        ))}
      </div>
      <IconButton icon="close" label="Clear selection" onClick={onClear} className="shrink-0" />
    </div>
  );
}
