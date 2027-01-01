// Existing layouts used 1 for half width and 2 for full width.
export const ROW = 48;
export const GAP = 16;
export const isGridSize = s => !!s && Number.isInteger(s.columns) && s.columns >= 3 && s.columns <= 12 &&
  Number.isInteger(s.rows) && (s.rows === 0 || (s.rows >= 3 && s.rows <= 60)) && Object.keys(s).every(k=>['columns','rows','x','y','moved'].includes(k)) &&
  (Object.keys(s).length===2 || (Number.isInteger(s.x) && s.x>=0 && s.x<=12-s.columns &&
    Number.isInteger(s.y) && s.y>=0 && s.y<=500 && Number.isSafeInteger(s.moved) && s.moved>0));
export const reportSize = (value, wide = false) => isGridSize(value) ? value :
  { columns: (value === 2 || (!value && wide)) ? 12 : 6, rows: 0 };
export const isWide = (widths, id, start) => reportSize(widths?.[id], start).columns === 12;
export const gridStyle = ({columns,rows,x,y,moved}) => ({
  '--slot-x': x, '--slot-y': y, '--slot-time': moved,
  '--report-columns': columns,
  '--report-height': rows ? (rows * ROW - GAP) + 'px' : undefined,
});
export const rowCount = height => Math.round((height + GAP) / ROW);
export function snapSize(size, height, across, down) {
  return {
    columns: Math.max(3, Math.min(12, size.columns + across)),
    rows: down ? Math.max(3, Math.min(60, (size.rows || rowCount(height)) + down)) : size.rows,
  };
}

// Newest move wins. Fit displaced cards alongside it, then below the nearest obstruction.
export function arrangeReports(slots) {
  const placed=[];
  const result=[];
  slots.map((slot,i)=>({...slot,i})).sort((a,b)=>b.moved-a.moved).forEach(slot=>{
    let top = slot.y * ROW;
    const choices=Array.from({length:13-slot.columns},(_,i)=>i)
      .sort((a,b)=>Math.abs(a-slot.x)-Math.abs(b-slot.x));
    for (;;) {
      const row = placed.filter(p=>top<p.bottom && top+slot.height>p.top);
      const x=choices.find(left=>row.every(p=>left>=p.right || left+slot.columns<=p.x));
      if(x!==undefined){
        const rect={x,top,right:x+slot.columns,bottom:top+slot.height};
        placed.push(rect);
        result[slot.i]=rect;
        break;
      }
      top=Math.min(...row.map(p=>p.bottom));
    }
  });
  return result;
}
