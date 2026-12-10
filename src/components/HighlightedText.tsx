import { useEffect, useMemo, useRef } from 'react';
import { findQuote } from '../lib/normalize';
import type { Label, Point } from '../lib/types';

interface Props {
  text: string;
  points: Point[];
  activeId: string | null;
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
export default function HighlightedText({ text, points, activeId }: Props) {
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

  useEffect(() => {
    if (!activeId) return;
    const el = containerRef.current?.querySelector('.hl-active');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  return (
    <div className="original-text" ref={containerRef}>
      {segments.map((seg, i) => {
        if (!seg.marks.length) return <span key={i}>{seg.text}</span>;
        const active = seg.marks.find((m) => m.id === activeId);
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
