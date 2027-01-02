import { gridStyle } from '../../lib/reportWidths.js';
import { useRef } from 'react';
import { CardCorner, IconButton, cx } from '../../components/ui.jsx';
import { EdgeControls } from './OnToday.jsx';
import ReportEdit from './ReportEdit.jsx';
import ResizeCorner from './ResizeCorner.jsx';

const together = (a, b) => Boolean(b) && a.size.columns === 6 && b.size.columns === 6 && (a.after === b.id || b.after === a.id); // in either order, when both are half width

/**
 * @param {{ cards: Array<{id: string, title: string, size: { columns: number, rows: number }, added?: boolean, closed?: boolean, fixed?: boolean}>, order: string[], onHide: Function, onRemove: Function, onWide: Function, tools?: object, children: (card: object) => any }} props
 * `order` is every card's id, hidden ones too, so they keep their place. `tools` are a card's own controls, by its id.
 */
export default function TodayGrid({ cards, order, onHide, onRemove, onWide, tools = {}, children }) {
  const boxes = useRef(new Map());
  const shown = order.map((id) => cards.find((c) => c.id === id)).filter(Boolean);
  return (
    <div className="report-grid">
      {shown.map((card, i) => {
        const starts = together(card, shown[i + 1]);

        // In the card's own top bar: the pencil on a report, the cross, then the handle to move it (F-413).
        const controls = (
          <>
            {tools[card.id]}
            {card.added && <ReportEdit id={card.id} title={card.title} />}
            <IconButton
              icon="close"
              label={`${card.added ? 'Remove' : 'Hide'} ${card.title}`}
              onClick={() => (card.added ? onRemove(card.id) : onHide(card.id))}
            />
          </>
        );
        return (
          <div
            key={card.id}
            data-card={card.id}
            ref={(el) => {
              if (el) boxes.current.set(card.id, el);
              else boxes.current.delete(card.id);
            }}
            style={gridStyle(card.closed ? { ...card.size, rows: 0 } : card.size)}
            className={cx('report-slot group/card relative min-w-0 has-[>[data-body]:empty]:hidden', starts && 'lg:col-start-1')}
          >
            <div data-body className="report-content">
              {card.id === 'figures' ? children(card) : <CardCorner.Provider value={controls}>{children(card)}</CardCorner.Provider>}
            </div>
            <ResizeCorner
              moveOnly={card.closed || card.id === 'figures'}
              box={{
                get current() {
                  return boxes.current.get(card.id);
                },
              }}
              title={card.title}
              size={card.size}
              onWide={(wide) => onWide(card.id, wide)}
            />
            {card.id === 'figures' && <EdgeControls>{controls}</EdgeControls>}
          </div>
        );
      })}
    </div>
  );
}
