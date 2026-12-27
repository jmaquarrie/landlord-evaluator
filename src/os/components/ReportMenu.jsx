// Print and Save as PDF for a report or a dashboard. Both use the same pages, made in the browser from
// what is on screen, with the filters picked (F-579, decision 170).
import { createContext, useContext, useRef, useState } from 'react';
import { noticeDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu } from '../components.jsx';
import { saveBlob } from '../api.js';
import { useSession } from '../session.jsx';
import { fullDate, todayIso } from '../format.js';
import { loaded, printPdf } from '../printPdf.js';

/**
 * `items` go in the page's Actions menu. Put `area` on the element to print, or on anything inside an
 * element marked `data-report`. `about` is the period, in words. `before` runs first, such as to show a hidden pane.
 */
export function useReport({ title, about, before, disabled }) {
  const session = useSession();
  const area = useRef(null);
  const [busy, setBusy] = useState(false);
  const make = async (use) => {
    setBusy(true);
    try {
      before?.();
      const { drawReport, pdfName, readReport } = await import('../../lib/reportPdf.js');
      const root = area.current.closest('[data-report]') || area.current;
      await loaded(root);
      const blocks = (await readReport(root)).filter((b) => b.type !== 'heading' || b.text !== title);
      const line = [session.entity?.name || 'All owners', about, `Made ${fullDate(todayIso())}`].filter(Boolean).join(' · ');
      const bytes = await drawReport({ title, about: line, blocks });
      await use(new Blob([bytes], { type: 'application/pdf' }), pdfName(title, todayIso()));
    } catch (e) {
      await noticeDialog({ title: 'The report could not be made', message: e.message });
    } finally {
      setBusy(false);
    }
  };
  return {
    area,
    items: [
      { label: 'Print', disabled: busy || disabled, onClick: () => make(printPdf) },
      { label: 'Save as PDF', disabled: busy || disabled, onClick: () => make(saveBlob) },
    ],
  };
}

/** True around the reports on Today, which has no Actions menus. Print one from its own page. */
export const NoReportMenu = createContext(false);

/** The Actions menu of a Finance report. `items` are added after Print and Save as PDF. */
export default function ReportMenu({ items = [], ...report }) {
  const { area, items: files } = useReport(report);
  if (useContext(NoReportMenu)) return null;
  return <span ref={area} className="contents"><ActionsMenu size="sm" items={[...files, ...items]} /></span>;
}
