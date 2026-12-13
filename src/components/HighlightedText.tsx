import { useEffect, useMemo, useRef } from 'react';
import { highlightSegments } from '../lib/highlight';
import type { Point } from '../lib/types';

interface Props {
  text: string;
  points: Point[];
  /** Points whose quotes are emphasised (the tapped point, or the field being edited). */
  activeIds: string[];
}

/** Renders the client's text as plain text, with every quoted phrase highlighted. */
export default function HighlightedText({ text, points, activeIds }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  const segments = useMemo(() => highlightSegments(text, points), [text, points]);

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
        if (!seg.label) return <span key={i}>{seg.text}</span>;
        const active = seg.ids.some((id) => activeIds.includes(id));
        return (
          <mark key={i} className={`hl hl-${seg.label.toLowerCase()}${active ? ' hl-active' : ''}`}>
            {seg.text}
          </mark>
        );
      })}
    </div>
  );
}
