import { useRef, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { noticeDialog } from '../ConfirmDialog.jsx';
import { saveBlob } from '../api.js';
import { useSession } from '../session.jsx';
import { fullDate, todayIso } from '../format.js';

/** Saves the report around it as a PDF: what is on screen, with the filters picked (F-579). */
export default function ExportPdf({ title, about, disabled }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const button = useRef(null);
  const save = async () => {
    setBusy(true);
    try {
      const { drawReport, pdfName, readReport } = await import('../../lib/reportPdf.js');
      const blocks = await readReport(button.current.closest('[data-report]'));
      const line = [session.entity?.name || 'All owners', about, `Made ${fullDate(todayIso())}`].filter(Boolean).join(' · ');
      const bytes = await drawReport({ title, about: line, blocks });
      saveBlob(new Blob([bytes], { type: 'application/pdf' }), pdfName(title, todayIso()));
    } catch (e) {
      await noticeDialog({ title: 'The PDF could not be made', message: e.message });
    } finally {
      setBusy(false);
    }
  };
  return <span ref={button} className="contents"><Button size="sm" disabled={busy || disabled} onClick={save}>{busy ? 'Making PDF' : 'Export PDF'}</Button></span>;
}
