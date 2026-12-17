import type { ReactNode } from 'react';
import { getItem } from '../lib/checklist';
import { messageLabel, type Choice, type Conflict, type ProjectView } from '../lib/project';
import type { DecisionStatus, Label, Notice, Point } from '../lib/types';
import type { Score } from '../lib/score';
import MessagesPanel, { type MessageText } from './MessagesPanel';
import ScorePanel from './ScorePanel';

export type { Notice } from '../lib/types';

interface Props {
  view: ProjectView;
  messages: MessageText[];
  notices: Notice[];
  activeIds: string[];
  onActivate: (ids: string[]) => void;
  onOpenBrief: () => void;
  /** Re-runs only the AI step (offered when the AI review was unavailable). */
  onRetryAi?: () => void;
  onChoose: (conflictId: string, choice: Choice) => void;
  /** The "Add client reply" panel when open, else null. */
  replyPanel: ReactNode;
  onOpenReply: () => void;
  /** Copies the follow-up (only shown once there is a reply). */
  onCopyFollowUp?: () => void;
  copyStatus?: string | null;
  score: Score;
  /** Score before the latest reply (null before any reply). */
  previousScore: number | null;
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
  changed: 'Changed: pick one',
};

function decisionName(p: Point): string {
  if (p.finish) return 'Finish line';
  return typeof p.decision === 'number' ? getItem(p.decision).short : 'Other';
}

/** Where the quote comes from: Request or Reply n. */
function SourceBadge({ p }: { p: Point }) {
  const msg = p.msg ?? 0;
  return <span className={`tag tag-source${msg ? ' tag-reply' : ''}`}>{messageLabel(msg)}</span>;
}

export default function ReviewScreen(props: Props) {
  const { view, messages, notices, activeIds, onActivate, onOpenBrief, onRetryAi, onChoose, replyPanel, onOpenReply, onCopyFollowUp, copyStatus, score, previousScore } = props;
  const { analysis } = view;
  const replies = messages.length - 1;
  const askFirst = score.askFirst;
  const askQuestion = askFirst ? (analysis.questions.find((q) => q.decision === askFirst.id)?.text ?? getItem(askFirst.id).question) : null;
  /** A conflict the user still has to decide (a dropped feature is already out). */
  const waiting = view.openConflicts.some((c) => !c.applied);
  const latest = view.changes[view.changes.length - 1];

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
            <span className="tags">
              {replies > 0 && <SourceBadge p={p} />}
              <span className="tag">{decisionName(p)}</span>
            </span>
          </span>
          <q className="point-quote">{p.quote}</q>
          {p.label === 'Unclear' && p.reason && <span className="point-reason">{p.reason}</span>}
        </button>
      </li>
    );
  };

  const conflictCard = (c: Conflict) => (
    <li key={c.id} className="conflict">
      <p className="conflict-title">
        {getItem(c.decision).title}: {c.applied ? 'the client took this out, so it is excluded now' : 'the client said two different things'}
      </p>
      <div className="conflict-options">
        {[
          { which: 'old' as Choice, p: c.old, label: 'Earlier' },
          { which: 'new' as Choice, p: c.new, label: 'Now' },
        ].map(({ which, p, label }) => (
          <div key={which} className="conflict-option">
            <button type="button" className="point point-confirmed conflict-quote" onClick={() => onActivate([p.id])}>
              <span className="point-top">
                <span className="point-statement">
                  {label}: {p.statement}
                </span>
                <SourceBadge p={p} />
              </span>
              <q className="point-quote">{p.quote}</q>
            </button>
            <button type="button" className="btn btn-next btn-small" onClick={() => onChoose(c.id, which)}>
              {!c.applied ? 'Use this' : which === 'old' ? 'Keep it in' : 'OK, leave it out'}
            </button>
          </div>
        ))}
      </div>
    </li>
  );

  return (
    <section className="screen review-screen" aria-labelledby="review-title">
      {replies > 0 && (
        <ol className="timeline" aria-label="Conversation so far">
          {messages.map((m) => (
            <li key={m.index}>
              <a href={`#message-${m.index}`} className={`timeline-step${m.index === replies ? ' timeline-now' : ''}`}>
                {m.index === 0 ? 'Original request' : messageLabel(m.index)}
              </a>
            </li>
          ))}
        </ol>
      )}

      <ScorePanel score={score} settledCount={analysis.settledCount} previous={previousScore} askQuestion={askQuestion} />

      {notices.map((n) =>
        n.pending ? (
          <p key={n.text} className="notice notice-pending" role="status">
            <span className="spinner" aria-hidden="true" /> {n.text}
          </p>
        ) : n.retry && onRetryAi ? (
          <div key={n.text} className="notice notice-warn notice-with-action" role="alert">
            <p>{n.text}</p>
            <button type="button" className="btn btn-ghost btn-small" onClick={onRetryAi}>
              Try AI review again
            </button>
          </div>
        ) : (
          <p key={n.text} className={`notice${n.warn ? ' notice-warn' : ''}`} role={n.warn ? 'alert' : undefined}>
            {n.text}
          </p>
        ),
      )}

      {latest && (
        <section className="card changes" aria-labelledby="h-changes">
          <h2 id="h-changes" className="card-title">
            What {messageLabel(latest.msg)} changed
          </h2>
          <ul className="change-list">
            <li>
              <strong>{latest.confirmed.length}</strong> newly confirmed
              {latest.resolved.length > 0 && (
                <>
                  , <strong>{latest.resolved.length}</strong> unclear point{latest.resolved.length === 1 ? '' : 's'} settled
                </>
              )}
              {latest.excluded.length > 0 && (
                <>
                  , <strong>{latest.excluded.length}</strong> excluded
                </>
              )}
            </li>
            {latest.unclear.length > 0 && (
              <li>
                <strong>{latest.unclear.length}</strong> answer{latest.unclear.length === 1 ? ' is' : 's are'} still vague
              </li>
            )}
            {view.openConflicts.length > 0 && (
              <li className="change-warn">
                <strong>{view.openConflicts.length}</strong> changed from before: {waiting ? 'pick which one stands below' : 'see below'}
              </li>
            )}
            <li>
              <strong>{analysis.questions.length}</strong> question{analysis.questions.length === 1 ? '' : 's'} still open
            </li>
          </ul>
          {latest.resolved.length > 0 && (
            <ul className="resolved-list">
              {latest.resolved.map((r) => (
                <li key={r.point.id}>
                  <q>{r.point.quote}</q> → <q>{r.by.quote}</q>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {replyPanel ?? (
        <div className="reply-cta">
          <button type="button" className="btn btn-next" onClick={onOpenReply}>
            + Add client reply
          </button>
          <span className="hint">When the client answers your questions, paste the answer to settle open items.</span>
        </div>
      )}

      <div className="review-grid">
        <div className="review-points">
          {view.openConflicts.length > 0 && (
            <section className="group group-changed" aria-labelledby="h-Changed">
              <h2 id="h-Changed" className="group-title">
                Changed <span className="count">{view.openConflicts.length}</span>
              </h2>
              <p className="group-help">
                A reply says something different from before. {waiting ? 'Pick which one stands; until then it stays open.' : 'What the client took out is already excluded; you can bring it back.'}
              </p>
              <ul className="points conflicts">{view.openConflicts.map(conflictCard)}</ul>
            </section>
          )}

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
            <p className="group-help">Important decisions the client has not mentioned yet.</p>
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
          <MessagesPanel
            messages={messages}
            points={[...analysis.points, ...view.openConflicts.flatMap((c) => [c.old, c.new])]}
            activeIds={activeIds}
            hint="Tap a point to find its quote."
          />

          <section className="card" aria-labelledby="h-questions">
            <h2 id="h-questions" className="card-title">
              {replies > 0 ? 'Questions still open' : 'Questions to ask the client'}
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
            {onCopyFollowUp && analysis.questions.length > 0 && (
              <div className="copy-row">
                <button type="button" className="btn btn-ghost btn-small" onClick={onCopyFollowUp}>
                  Copy follow-up
                </button>
                <span className="toast" role="status" aria-live="polite">
                  {copyStatus}
                </span>
              </div>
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
        {!replyPanel && (
          <button type="button" className="btn btn-next bar-reply" onClick={onOpenReply}>
            + Add client reply
          </button>
        )}
        <button type="button" className="btn btn-primary btn-wide" onClick={onOpenBrief}>
          Open brief →
        </button>
      </div>
    </section>
  );
}
