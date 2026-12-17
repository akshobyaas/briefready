import { useState } from 'react';
import type { Score } from '../lib/score';
import type { Affects, DecisionStatus } from '../lib/types';

interface Props {
  score: Score;
  settledCount: number;
  /** Score before the latest client reply, if there is one. */
  previous: number | null;
  /** The question to ask first (for score.askFirst). */
  askQuestion: string | null;
}

const STATE_TEXT: Record<DecisionStatus, string> = {
  settled: 'Confirmed',
  unclear: 'Unclear',
  mentioned: 'Mentioned, not settled',
  missing: 'Missing',
  changed: 'Changed: pick one',
};

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Readiness status, the weighted score (tap to see how it is made), impact bars and "Ask this first". */
export default function ScorePanel({ score, settledCount, previous, askQuestion }: Props) {
  const [open, setOpen] = useState(false);
  const blockersText = score.openBlockers === 1 ? '1 blocker still open' : `${score.openBlockers} blockers still open`;
  return (
    <div className={`readiness ${score.ready ? 'ready' : 'not-ready'}`}>
      <div className="readiness-top">
        <div role="status">
          <h1 id="review-title" className="readiness-title" tabIndex={-1}>
            {score.ready ? 'Ready to quote' : 'Not ready to quote'}
          </h1>
          <p className="readiness-count">
            {score.ready ? 'All 5 blockers confirmed' : blockersText} · <strong>{settledCount} of 12</strong> decisions settled
          </p>
        </div>
        <button type="button" className="score" aria-expanded={open} aria-controls={open ? 'score-detail' : undefined} onClick={() => setOpen((v) => !v)}>
          <span className="score-num">
            {previous !== null && previous !== score.total && (
              <span className="score-prev" aria-label={`up from ${previous}`}>
                {previous} →{' '}
              </span>
            )}
            {score.total}
          </span>
          <span className="score-of">/100 readiness</span>
          <span className="score-how">{open ? 'Hide how' : 'How is this worked out?'}</span>
        </button>
      </div>

      <div className="impact" role="group" aria-label="How settled each area is">
        {(['Price', 'Timeline', 'Scope'] as Affects[]).map((a) => (
          <div key={a} className="impact-row">
            <span className="impact-name">{a}</span>
            <span className="impact-bar" role="meter" aria-label={`${a} settled`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={score.impact[a]}>
              <span className="impact-fill" style={{ width: `${score.impact[a]}%` }} />
            </span>
            <span className="impact-value">{score.impact[a]}%</span>
          </div>
        ))}
      </div>

      {open && (
        <div id="score-detail" className="score-detail" role="region" aria-label="How is this worked out?" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Decision</th>
                <th scope="col">Weight</th>
                <th scope="col">State</th>
                <th scope="col">Points</th>
              </tr>
            </thead>
            <tbody>
              {score.rows.map((r) => (
                <tr key={r.id} className={`row-${r.status}`}>
                  <td>
                    {r.id}. {r.title}
                    {r.blocker && <span className="tag tag-blocker">Blocker</span>}
                  </td>
                  <td>{r.weight}</td>
                  <td>
                    {STATE_TEXT[r.status]}
                    {r.id === 10 && r.factor > 0 && r.status !== 'settled' ? ' (finish lines)' : ''}
                  </td>
                  <td>{fmt(Math.round(r.earned * 10) / 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            Confirmed counts in full, Unclear 40%, mentioned but not settled 30%, Changed or Missing 0%. The weights are a guide based on
            common freelancer experience and our survey, not a scientific measure. "Ready to quote" needs all 5 blockers confirmed,
            whatever the score.
          </p>
        </div>
      )}

      {score.askFirst && askQuestion && (
        <div className="ask-first">
          <p className="ask-first-label">
            Ask this first <span className="hint">({score.askFirst.title.toLowerCase()}, worth {fmt(Math.round((score.askFirst.weight - score.askFirst.earned) * 10) / 10)} points)</span>
          </p>
          <p className="ask-first-q">{askQuestion}</p>
        </div>
      )}
    </div>
  );
}
