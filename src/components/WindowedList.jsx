import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Renders only the rows near the visible part of a long, fixed-row-height
// list; the rest is two empty spacers, so DOM size no longer grows with
// the list. `scrollRef` is the scrolling ancestor. The row height is
// measured from a rendered row, so it follows the desktop/phone densities
// without being told. A row may grow temporarily (e.g. an inline menu
// under it): the list just gets taller, and OVERSCAN covers the drift.
const OVERSCAN = 30;
const FALLBACK_ROW_PX = 24;

function WindowedList({ count, renderRow, scrollRef }) {
  const bodyRef = useRef(null);
  const [rowPx, setRowPx] = useState(FALLBACK_ROW_PX);
  const [range, setRange] = useState({ start: 0, end: OVERSCAN * 2 });

  useLayoutEffect(() => {
    // The shortest of the first few rows: one of them may be holding an
    // open inline menu, which must not be taken for the row height.
    const kids = Array.from(bodyRef.current?.children || []).slice(1, -1).slice(0, 8);
    const h = kids.length ? Math.min(...kids.map((k) => k.getBoundingClientRect().height)) : 0;
    if (h > 0 && Math.abs(h - rowPx) > 0.5) setRowPx(h);
  });

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const body = bodyRef.current;
      if (!body) return;
      const top = scroller.getBoundingClientRect().top - body.getBoundingClientRect().top;
      const first = Math.floor(Math.max(0, top) / rowPx);
      const visible = Math.ceil(scroller.clientHeight / rowPx);
      const start = Math.max(0, first - OVERSCAN);
      const end = Math.min(count, first + visible + OVERSCAN);
      setRange((r) => (r.start === start && r.end === end ? r : { start, end }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', schedule);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollRef, rowPx, count]);

  const start = Math.min(range.start, Math.max(0, count - 1));
  const end = Math.min(range.end, count);
  const rows = [];
  for (let i = start; i < end; i++) rows.push(renderRow(i));
  return (
    <div ref={bodyRef}>
      <div style={{ height: start * rowPx }} />
      {rows}
      <div style={{ height: (count - end) * rowPx }} />
    </div>
  );
}

export { WindowedList };
