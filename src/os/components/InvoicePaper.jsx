// An invoice as it will print. The words come from invoiceDoc(), as the PDF's do (server/src/domain/invoicePdf.js).
import { invoiceDoc } from '../../lib/invoiceDoc.js';

export default function InvoicePaper({ invoice, sender, number }) {
  const d = invoiceDoc(invoice, sender || {}, { number });
  const who = (label, { name, lines }) => (
    <div>
      <div className="soft">{label}</div>
      <div className="name">{name || '…'}</div>
      {lines.map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
  return (
    <section aria-label="Preview" className="invoice-sheet panel overflow-hidden">
      <div className="invoice-paper">
        <div className="flex items-end justify-between"><span className="title">{d.title}</span><span className="total">{d.number}</span></div>
        <div className="grid grid-cols-2 gap-[2.5cqw] pt-[3cqw]">{who('From', d.from)}{who('To', d.to)}</div>
        <div className="facts">{d.facts.map(([label, value]) => <div key={label}><div className="soft">{label}</div><strong>{value || '…'}</strong></div>)}</div>
        <div className="pt-[2.5cqw]" style={{ '--figures': d.columns.length - 1 }}>
          <div className="line soft">{d.columns.map((c) => <span key={c}>{c}</span>)}</div>
          {d.rows.map((r, i) => <div key={i} className="line">{r.map((v, n) => <span key={n}>{v}</span>)}</div>)}
        </div>
        <div className="space-y-[0.5cqw] pt-[2.5cqw]">
          {d.sums.map(([label, value]) => <div key={label} className="sum"><span>{label}</span><span>{value}</span></div>)}
          <div className="sum total"><span>{d.total[0]}</span><span>{d.total[1]}</span></div>
        </div>
        {d.pay.length > 0 && (
          <div className="pt-[3cqw]">
            <div className="name">How to pay</div>
            {d.pay.map(([label, value]) => <div key={label} className="flex"><span className="w-[17cqw] opacity-60">{label}</span><span>{value}</span></div>)}
          </div>
        )}
        {d.message && <p className="whitespace-pre-line pt-[2.5cqw]">{d.message}</p>}
        <div className="soft mt-auto pt-[4cqw]">{d.foot}</div>
        {d.void && <div aria-hidden="true" className="void">VOID</div>}
      </div>
    </section>
  );
}
