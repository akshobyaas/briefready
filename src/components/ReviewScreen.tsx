import { useState } from 'react';
import { getItem } from '../lib/checklist';
import type { Analysis, DecisionStatus, Label, Point } from '../lib/types';
import HighlightedText from './HighlightedText';

interface Props {
  analysis: Analysis;
  notices: string[];
  clientName: string | null;
  onBack: () => void;
}

const SECTIONS: { label: Label; title: string; empty: string; help: string }[] = [
  { label: 'Confirmed', title: 'Confirmed', help: 'The client clearly said this.', empty: 'Nothing is clearly confirmed yet.' },
  { label: 'Unclear', title: 'Unclear', help: 'Mentioned, but vague. Ask about it.', empty: 'Nothing vague found.' },
  { label: 'Excluded', title: 'Excluded', help: 'The client said they do not want this.', empty: '' },
];

const STATUS_TEXT: Record<DecisionStatus, string> = {
  settled: 'Settled',
  unclear: 'Unclear',
  mentioned: 'Mentioned, not settled',
  missing: 'Missing',
};

function decisionName(p: Point): string {
  return typeof p.decision === 'number' ? getItem(p.decision).short : 'Other';
}

export default function ReviewScreen({ analysis, notices, clientName, onBack }: Props) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const openBlockers = analysis.decisions.filter((d) => d.item.blocker && d.status !== 'settled');

  const pointCard = (p: Point) => (
    <li key={p.id}>
      <button
        type="button"
        className={`point point-${p.label.toLowerCase()}${activeId === p.id ? ' point-active' : ''}`}
        aria-pressed={activeId === p.id}
        onClick={() => setActiveId(activeId === p.id ? null : p.id)}
      >
        <span className="point-top">
          <span className="point-statement">{p.statement}</span>
          <span className="tag">{decisionName(p)}</span>
        </span>
        <q className="point-quote">{p.quote}</q>
        {p.label === 'Unclear' && p.reason && <span className="point-reason">{p.reason}</span>}
      </button>
    </li>
  );

  return (
    <section className="screen review-screen" aria-labelledby="review-title">
      <div className="review-head">
        <button type="button" className="btn btn-ghost btn-small" onClick={onBack}>
          ← Edit request
        </button>
      </div>

      <div className={`readiness ${analysis.ready ? 'ready' : 'not-ready'}`} role="status">
        <h1 id="review-title" className="readiness-title">
          {analysis.ready ? 'Ready to quote' : 'Not ready to quote'}
        </h1>
        <p className="readiness-count">
          <strong>{analysis.settledCount} of 12</strong> decisions settled
        </p>
        {!analysis.ready && openBlockers.length > 0 && (
          <p className="readiness-detail">Still open: {openBlockers.map((d) => d.item.short).join(', ')}</p>
        )}
      </div>

      {notices.map((n) => (
        <p key={n} className="notice">
          {n}
        </p>
      ))}

      <div className="review-grid">
        <div className="review-points">
          {SECTIONS.map((s) => {
            const items = analysis.points.filter((p) => p.label === s.label);
            if (!items.length && !s.empty) return null;
            return (
              <section key={s.label} className={`group group-${s.label.toLowerCase()}`} aria-labelledby={`h-${s.label}`}>
                <h2 id={`h-${s.label}`} className="group-title">
                  {s.title} <span className="count">{items.length}</span>
                </h2>
                <p className="group-help">{s.help}</p>
                {items.length ? <ul className="points">{items.map(pointCard)}</ul> : <p className="empty">{s.empty}</p>}
              </section>
            );
          })}

          <section className="group group-missing" aria-labelledby="h-missing">
            <h2 id="h-missing" className="group-title">
              Missing <span className="count">{analysis.missing.length}</span>
            </h2>
            <p className="group-help">Important decisions the request never mentions.</p>
            {analysis.missing.length ? (
              <ul className="points">
                {analysis.missing.map((item) => (
                  <li key={item.id} className="point point-missing">
                    <span className="point-top">
                      <span className="point-statement">{item.title}</span>
                      {item.blocker && <span className="tag tag-blocker">Blocker</span>}
                    </span>
                    <span className="point-affects">Affects: {item.affects.join(', ').toLowerCase()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">Every decision is at least mentioned.</p>
            )}
          </section>
        </div>

        <aside className="review-side">
          <section className="card original" aria-labelledby="h-original">
            <h2 id="h-original" className="card-title">
              Original request
            </h2>
            {clientName && <p className="hint">Only {clientName}'s messages, timestamps removed.</p>}
            <HighlightedText text={analysis.clientText} points={analysis.points} activeId={activeId} />
            <p className="hint legend">
              <span className="hl hl-confirmed">confirmed</span> <span className="hl hl-unclear">unclear</span>{' '}
              <span className="hl hl-excluded">excluded</span> · Tap a point to find its quote.
            </p>
          </section>

          <section className="card" aria-labelledby="h-questions">
            <h2 id="h-questions" className="card-title">
              Questions to ask the client
            </h2>
            {analysis.questions.length ? (
              <ol className="questions">
                {analysis.questions.map((q) => (
                  <li key={q.id}>
                    {q.text}
                    {q.blocker && <span className="tag tag-blocker">Blocker</span>}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">No open questions.</p>
            )}
          </section>

          <section className="card" aria-labelledby="h-checklist">
            <h2 id="h-checklist" className="card-title">
              Decision checklist
            </h2>
            <ul className="checklist">
              {analysis.decisions.map((d) => (
                <li key={d.item.id} className={`check check-${d.status}`}>
                  <span className="dot" aria-hidden="true" />
                  <span className="check-name">
                    {d.item.id}. {d.item.title}
                  </span>
                  <span className="check-status">{STATUS_TEXT[d.status]}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </section>
  );
}
