import { useState } from 'react';
import type { Point } from '../lib/types';
import HighlightedText from './HighlightedText';

interface Props {
  text: string;
  points: Point[];
  activeIds: string[];
  clientName: string | null;
  hint: string;
  className?: string;
  title?: string;
  id?: string;
}

/** "Original request" card: the client's text with quoted phrases highlighted. Can be folded on phones. */
export default function OriginalPanel({ text, points, activeIds, clientName, hint, className = '', title = 'Original request', id }: Props) {
  const [open, setOpen] = useState(true);
  return (
    <section id={id} className={`card original ${open ? '' : 'original-folded'} ${className}`} aria-label={title}>
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        <button type="button" className="link-btn" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} ${title.toLowerCase()}`} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open && (
        <>
          {clientName && <p className="hint">Only {clientName}'s messages, timestamps removed.</p>}
          <HighlightedText text={text} points={points} activeIds={activeIds} />
          <p className="hint legend">
            <span className="hl hl-confirmed">confirmed</span> <span className="hl hl-unclear">unclear</span>{' '}
            <span className="hl hl-excluded">excluded</span> · {hint}
          </p>
        </>
      )}
    </section>
  );
}
