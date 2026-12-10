import { useEffect, useMemo, useRef } from 'react';
import { findQuote } from '../lib/normalize';
import type { Label, Point } from '../lib/types';

interface Props {
  text: string;
  points: Point[];
  /** Points whose quotes are emphasised (the tapped point, or the field being edited). */
  activeIds: string[];
}

interface Mark {
  start: number;
  end: number;
  id: string;
  label: Label;
}

interface Segment {
  text: string;
  marks: Mark[];
}

/** Renders the client's text as plain text, with every quoted phrase highlighted. */
export default function HighlightedText({ text, points, activeIds }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  const segments = useMemo<Segment[]>(() => {
    const marks: Mark[] = [];
    for (const p of points) {
      const span = findQuote(text, p.quote);
      if (span) marks.push({ ...span, id: p.id, label: p.label });
    }
    const cuts = new Set<number>([0, text.length]);
    for (const m of marks) {
      cuts.add(m.start);
      cuts.add(m.end);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    const out: Segment[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const s = sorted[i];
      const e = sorted[i + 1];
      if (e <= s) continue;
      out.push({ text: text.slice(s, e), marks: marks.filter((m) => m.start <= s && e <= m.end) });
    }
    return out;
  }, [text, points]);

  const activeKey = activeIds.join(',');
  useEffect(() => {
    if (!activeKey) return;
    const box = containerRef.current;
    const el = box?.querySelector<HTMLElement>('.hl-active');
    if (!box || !el) return;
    // scroll only inside the text box, so the page itself does not jump
    const top = el.offsetTop - box.clientHeight / 3; // .original-text is position: relative
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [activeKey]);

  return (
    <div className="original-text" ref={containerRef}>
      {segments.map((seg, i) => {
        if (!seg.marks.length) return <span key={i}>{seg.text}</span>;
        const active = seg.marks.find((m) => activeIds.includes(m.id));
        const shown = active ?? seg.marks[0];
        return (
          <mark key={i} className={`hl hl-${shown.label.toLowerCase()}${active ? ' hl-active' : ''}`}>
            {seg.text}
          </mark>
        );
      })}
    </div>
  );
}
