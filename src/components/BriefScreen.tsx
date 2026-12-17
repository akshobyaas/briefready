import { useEffect, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from 'react';
import { copyText } from '../copy';
import { CLOSING_LINE, formatBrief, formatFollowUp, TBC, type Brief, type BriefItem, type CopyFormat } from '../lib/brief';
import type { FinishLine } from '../lib/finishLines';
import { messageLabel } from '../lib/project';
import type { Point } from '../lib/types';
import MessagesPanel, { type MessageText } from './MessagesPanel';

interface Props {
  brief: Brief;
  onChange: (brief: Brief) => void;
  /** Every point that can be shown (active points and both sides of open conflicts). */
  points: Point[];
  messages: MessageText[];
  activeIds: string[];
  onActivate: (ids: string[]) => void;
  /** Called after a successful copy that includes questions (keeps the snapshot for numbered replies). */
  onCopied: (finishSent: FinishLine[]) => void;
  finish: FinishLine[];
  /** Include the open finish lines in copied messages. */
  includeFinish: boolean;
  onIncludeFinish: (value: boolean) => void;
  /** Every blocker is settled (finish lines are then included by default). */
  ready: boolean;
  onAddReply: () => void;
}

/** Textarea that grows with its content. */
function AutoTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // a hidden box (Brief screen not shown yet) measures 0: wait until it is visible
      if (el.getClientRects().length === 0) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    // measure again when the box becomes visible or its width changes (text rewraps)
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}

let nextId = 1;
const newId = (prefix: string) => `${prefix}-new-${nextId++}`;

export default function BriefScreen({ brief, onChange, points, messages, activeIds, onActivate, onCopied, onAddReply, finish, includeFinish, onIncludeFinish, ready }: Props) {
  const [toast, setToast] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const replies = messages.length - 1;

  const pointOf = (id: string) => points.find((p) => p.id === id);
  const filled = brief.fields.filter((f) => f.value.trim()).length;

  const setField = (key: string, value: string) =>
    onChange({ ...brief, fields: brief.fields.map((f) => (f.key === key ? { ...f, value } : f)) });

  type ListKey = 'deliverables' | 'notIncluded' | 'questions';
  const setItem = (list: ListKey, id: string, patch: Partial<BriefItem>) =>
    onChange({ ...brief, [list]: brief[list].map((it) => (it.id === id ? { ...it, ...patch } : it)) });
  const removeItem = (list: ListKey, id: string) => onChange({ ...brief, [list]: brief[list].filter((it) => it.id !== id) });
  const addItem = (list: ListKey) =>
    onChange({ ...brief, [list]: [...brief[list], { id: newId(list), text: '', included: true, pointIds: [] }] });

  const copy = async (what: CopyFormat | 'followup') => {
    if (copying) return;
    setCopying(true);
    try {
      const sentFinish = includeFinish ? finish : finish.filter((f) => f.status === 'confirmed');
      const text = what === 'followup' ? formatFollowUp(brief, 'whatsapp', sentFinish) : formatBrief(brief, what, sentFinish);
      const ok = await copyText(text);
      if (ok) onCopied(sentFinish);
      setToast(
        ok
          ? what === 'whatsapp'
            ? 'Copied for WhatsApp'
            : what === 'text'
              ? 'Copied as text'
              : 'Follow-up copied'
          : 'Could not copy. Select the text and copy it manually.',
      );
    } finally {
      setCopying(false);
    }
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2500);
  };
  const setFieldFull = (key: string, patch: { value?: string; suggestion?: undefined }) =>
    onChange({ ...brief, fields: brief.fields.map((f) => (f.key === key ? { ...f, ...patch, suggestion: undefined } : f)) });

  return (
    <section className="screen brief-screen" aria-labelledby="brief-title">
      <div className="brief-head">
        <h1 id="brief-title" className="screen-title">
          Draft brief
        </h1>
        <p className="hint">
          Filled only from what the client confirmed ({filled} of {brief.fields.length} fields). Everything else says "{TBC}". Edit
          anything before copying.
        </p>
      </div>

      <div className="brief-grid">
        <div className="brief-main">
          <div className="card">
            <label className="field-label" htmlFor="brief-title-input">
              Title
            </label>
            <AutoTextarea
              id="brief-title-input"
              className="text-input title-input"
              value={brief.title}
              onChange={(e) => onChange({ ...brief, title: e.target.value.replace(/\r?\n/g, ' ') })}
              onKeyDown={(e) => {
                // a title is one line: it wraps to show all of it, Enter adds nothing
                if (e.key === 'Enter') e.preventDefault();
              }}
              onFocus={() => onActivate(brief.fields[0]?.pointIds ?? [])}
            />
            {brief.titleSuggestion && (
              <div className="suggestion" role="note">
                <span>
                  The client's reply suggests: <q>{brief.titleSuggestion}</q>
                </span>
                <span className="suggestion-actions">
                  <button type="button" className="btn btn-next btn-small" onClick={() => onChange({ ...brief, title: brief.titleSuggestion!, titleSuggestion: undefined })}>
                    Use it
                  </button>
                  <button type="button" className="link-btn" onClick={() => onChange({ ...brief, titleSuggestion: undefined })}>
                    Keep mine
                  </button>
                </span>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title">Details</h2>
            <div className="fields">
              {brief.fields.map((f) => {
                const tbc = !f.value.trim();
                const id = `field-${f.key}`;
                return (
                  <div key={f.key} className={`field ${tbc ? 'field-tbc' : 'field-set'}`}>
                    <div className="field-top">
                      <label htmlFor={id} className="field-name">
                        {f.label}
                      </label>
                      {tbc && <span className="tag tag-tbc">{TBC}</span>}
                    </div>
                    <AutoTextarea
                      id={id}
                      className="text-input"
                      value={f.value}
                      placeholder={TBC}
                      onChange={(e) => setField(f.key, e.target.value)}
                      onFocus={() => onActivate(f.pointIds)}
                    />
                    {f.suggestion && (
                      <div className="suggestion" role="note">
                        <span>
                          You edited this. The client's reply suggests: <q>{f.suggestion}</q>
                        </span>
                        <span className="suggestion-actions">
                          <button type="button" className="btn btn-next btn-small" onClick={() => setFieldFull(f.key, { value: f.suggestion })}>
                            Use it
                          </button>
                          <button type="button" className="link-btn" onClick={() => setFieldFull(f.key, {})}>
                            Keep mine
                          </button>
                        </span>
                      </div>
                    )}
                    {f.pointIds.length > 0 && (
                      <p className="field-source">
                        Client said:{' '}
                        {f.pointIds
                          .map(pointOf)
                          .filter((p): p is Point => !!p)
                          .map((p) => (
                            <span key={p.id} className="source-quote">
                              <q>{p.quote}</q>
                              {replies > 0 && <span className={`tag tag-source${p.msg ? ' tag-reply' : ''}`}>{messageLabel(p.msg ?? 0)}</span>}
                            </span>
                          ))}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <h2 className="card-title">Deliverables</h2>
            <p className="hint">Ticked items are included when you copy.</p>
            {brief.deliverables.length === 0 && <p className="empty">Nothing confirmed to deliver yet. Add items once agreed.</p>}
            <ul className="edit-list">
              {brief.deliverables.map((d, i) => (
                <li key={d.id} className="edit-row">
                  <label className="check-hit">
                    <input
                      type="checkbox"
                      className="check-input"
                      checked={d.included}
                      aria-label={`Include deliverable ${i + 1}`}
                      onChange={(e) => setItem('deliverables', d.id, { included: e.target.checked })}
                    />
                  </label>
                  <AutoTextarea
                    className={`text-input${d.included ? '' : ' muted'}`}
                    value={d.text}
                    aria-label={`Deliverable ${i + 1}`}
                    onChange={(e) => setItem('deliverables', d.id, { text: e.target.value })}
                    onFocus={() => onActivate(d.pointIds)}
                  />
                  <button type="button" className="icon-btn" aria-label={`Remove deliverable ${i + 1}`} onClick={() => removeItem('deliverables', d.id)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="link-btn" onClick={() => addItem('deliverables')}>
              + Add item
            </button>
          </div>

          {brief.notIncluded.length > 0 && (
            <div className="card">
              <h2 className="card-title">Not included</h2>
              <p className="hint">The client said they do not want these.</p>
              <ul className="edit-list">
                {brief.notIncluded.map((x, i) => (
                  <li key={x.id} className="edit-row">
                    <AutoTextarea
                      className="text-input"
                      value={x.text}
                      aria-label={`Not included ${i + 1}`}
                      onChange={(e) => setItem('notIncluded', x.id, { text: e.target.value })}
                      onFocus={() => onActivate(x.pointIds)}
                    />
                    <button type="button" className="icon-btn" aria-label={`Remove not included ${i + 1}`} onClick={() => removeItem('notIncluded', x.id)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {finish.length > 0 && (
            <div className="card finish-card">
              <h2 className="card-title">Finish lines to agree</h2>
              <p className="hint">For each confirmed feature, what "done" means, so both sides agree before work starts.</p>
              <ul className="finish-list">
                {finish.map((f) => (
                  <li key={f.key} className={`finish finish-${f.status}`}>
                    <button type="button" className="finish-btn" onClick={() => onActivate(f.pointId ? [f.pointId] : f.featurePointIds)}>
                      <span className="point-top">
                        <span className="point-statement">
                          {f.feature}: {f.line.toLowerCase()}
                        </span>
                        <span className={`tag ${f.status === 'confirmed' ? 'tag-confirmed' : 'tag-tbc'}`}>{f.status === 'confirmed' ? 'Confirmed' : TBC}</span>
                      </span>
                      {f.status === 'confirmed' ? <q className="point-quote">{f.quote}</q> : <span className="finish-q">{f.question}</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {finish.some((f) => f.status === 'tbc') && (
                <label className="check-label">
                  <input type="checkbox" className="check-input" checked={includeFinish} onChange={(e) => onIncludeFinish(e.target.checked)} />
                  Include finish lines in the copied message{ready ? '' : ' (they are added by default once all blockers are confirmed)'}
                </label>
              )}
            </div>
          )}

          <div className="card">
            <h2 className="card-title">Questions for the client</h2>
            <p className="hint">Most important first. Keep it to 3-5.</p>
            {brief.questions.length === 0 && <p className="empty">No open questions.</p>}
            <ol className="edit-list numbered">
              {brief.questions.map((q, i) => (
                <li key={q.id} className="edit-row">
                  <span className="num" aria-hidden="true">
                    {i + 1}.
                  </span>
                  <AutoTextarea
                    className="text-input"
                    value={q.text}
                    aria-label={`Question ${i + 1}`}
                    onChange={(e) => setItem('questions', q.id, { text: e.target.value })}
                    onFocus={() => onActivate([])}
                  />
                  <button type="button" className="icon-btn" aria-label={`Remove question ${i + 1}`} onClick={() => removeItem('questions', q.id)}>
                    ×
                  </button>
                </li>
              ))}
            </ol>
            {brief.questions.length < 5 && (
              <button type="button" className="link-btn" onClick={() => addItem('questions')}>
                + Add question
              </button>
            )}
            {brief.questions.some((q) => q.text.trim()) && <p className="closing-line">{CLOSING_LINE}</p>}
          </div>
        </div>

        <aside className="brief-side">
          <MessagesPanel className="brief-original" messages={messages} points={points} activeIds={activeIds} hint="Tap a field to see where it came from." />
        </aside>
      </div>

      <div className="action-bar brief-bar">
        <button type="button" className="btn btn-primary" onClick={() => copy('whatsapp')} disabled={copying}>
          Copy for WhatsApp
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => copy('text')} disabled={copying}>
          Copy as text
        </button>
        {replies > 0 && brief.questions.some((q) => q.text.trim()) && (
          <button type="button" className="btn btn-ghost" onClick={() => copy('followup')} disabled={copying}>
            Copy follow-up
          </button>
        )}
        <button type="button" className="btn btn-next" onClick={onAddReply}>
          + Add client reply
        </button>
        <p className="toast" role="status" aria-live="polite">
          {toast}
        </p>
      </div>
    </section>
  );
}
