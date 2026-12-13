import { getItem } from '../lib/checklist';
import type { Analysis, DecisionStatus, Label, Point } from '../lib/types';
import OriginalPanel from './OriginalPanel';

interface Props {
  analysis: Analysis;
  notices: Notice[];
  clientName: string | null;
  activeIds: string[];
  onActivate: (ids: string[]) => void;
  onOpenBrief: () => void;
  /** Re-runs only the AI step (offered when the AI review was unavailable). */
  onRetryAi?: () => void;
  /** True while an AI review is running. */
  busy?: boolean;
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

export interface Notice {
  text: string;
  /** Shown in warning colours (e.g. the AI failed and the rules took over). */
  warn?: boolean;
  /** Offer a "Try AI review again" button (the AI review was unavailable). */
  retry?: boolean;
}

export default function ReviewScreen({ analysis, notices, clientName, activeIds, onActivate, onOpenBrief, onRetryAi, busy = false }: Props) {
  const openBlockers = analysis.decisions.filter((d) => d.item.blocker && d.status !== 'settled');

  const pointCard = (p: Point) => {
    const active = activeIds.length === 1 && activeIds[0] === p.id;
    return (
      <li key={p.id}>
        <button
          type="button"
          className={`point point-${p.label.toLowerCase()}${active ? ' point-active' : ''}`}
          aria-pressed={active}
          onClick={() => onActivate(active ? [] : [p.id])}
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
  };

  return (
    <section className="screen review-screen" aria-labelledby="review-title">
      <div className={`readiness ${analysis.ready ? 'ready' : 'not-ready'}`} role="status">
        <h1 id="review-title" className="readiness-title">
          {analysis.ready ? 'Ready to quote' : 'Not ready to quote'}
        </h1>
        <p className="readiness-count">
          <strong>{analysis.settledCount} of 12</strong> decisions settled
        </p>
        <div
          className="meter"
          role="img"
          aria-label={(['settled', 'unclear', 'mentioned', 'missing'] as DecisionStatus[])
            .map((s) => `${analysis.decisions.filter((d) => d.status === s).length} ${STATUS_TEXT[s].toLowerCase()}`)
            .join(', ')}
        >
          {analysis.decisions.map((d) => (
            <span
              key={d.item.id}
              className={`meter-cell meter-${d.status}${d.item.blocker ? ' meter-blocker' : ''}`}
              title={`${d.item.id}. ${d.item.title}: ${STATUS_TEXT[d.status]}`}
            />
          ))}
        </div>
        <div className="meter-caption" aria-hidden="true">
          <span>Blockers</span>
          <span>Other decisions</span>
        </div>
        {!analysis.ready && openBlockers.length > 0 && (
          <p className="readiness-detail">Still open: {openBlockers.map((d) => d.item.short).join(', ')}</p>
        )}
      </div>

      {notices.map((n) =>
        n.retry && onRetryAi ? (
          <div key={n.text} className="notice notice-warn notice-with-action" role="alert">
            <p>{n.text}</p>
            <button type="button" className="btn btn-ghost btn-small" onClick={onRetryAi} disabled={busy} aria-busy={busy}>
              {busy ? (
                <>
                  <span className="spinner" aria-hidden="true" /> Checking with AI…
                </>
              ) : (
                'Try AI review again'
              )}
            </button>
          </div>
        ) : (
          <p key={n.text} className={`notice${n.warn ? ' notice-warn' : ''}`} role={n.warn ? 'alert' : undefined}>
            {n.text}
          </p>
        ),
      )}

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
          <OriginalPanel
            text={analysis.clientText}
            points={analysis.points}
            activeIds={activeIds}
            clientName={clientName}
            hint="Tap a point to find its quote."
          />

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

      <div className="action-bar review-bar">
        <button type="button" className="btn btn-primary btn-wide" onClick={onOpenBrief}>
          Open brief →
        </button>
      </div>
    </section>
  );
}
