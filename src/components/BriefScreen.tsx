import { useEffect, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from 'react';
import { copyText } from '../copy';
import { CLOSING_LINE, formatBrief, TBC, type Brief, type BriefItem, type CopyFormat } from '../lib/brief';
import type { Analysis } from '../lib/types';
import OriginalPanel from './OriginalPanel';

interface Props {
  brief: Brief;
  onChange: (brief: Brief) => void;
  analysis: Analysis;
  clientName: string | null;
  activeIds: string[];
  onActivate: (ids: string[]) => void;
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

export default function BriefScreen({ brief, onChange, analysis, clientName, activeIds, onActivate }: Props) {
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const quoteOf = (id: string) => analysis.points.find((p) => p.id === id)?.quote;
  const filled = brief.fields.filter((f) => f.value.trim()).length;

  const setField = (key: string, value: string) =>
    onChange({ ...brief, fields: brief.fields.map((f) => (f.key === key ? { ...f, value } : f)) });

  type ListKey = 'deliverables' | 'notIncluded' | 'questions';
  const setItem = (list: ListKey, id: string, patch: Partial<BriefItem>) =>
    onChange({ ...brief, [list]: brief[list].map((it) => (it.id === id ? { ...it, ...patch } : it)) });
  const removeItem = (list: ListKey, id: string) => onChange({ ...brief, [list]: brief[list].filter((it) => it.id !== id) });
  const addItem = (list: ListKey) =>
    onChange({ ...brief, [list]: [...brief[list], { id: newId(list), text: '', included: true, pointIds: [] }] });

  const copy = async (format: CopyFormat) => {
    const ok = await copyText(formatBrief(brief, format));
    setToast(ok ? (format === 'whatsapp' ? 'Copied for WhatsApp' : 'Copied as text') : 'Could not copy. Select the text and copy it manually.');
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2500);
  };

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
            <input
              id="brief-title-input"
              className="text-input title-input"
              value={brief.title}
              onChange={(e) => onChange({ ...brief, title: e.target.value })}
              onFocus={() => onActivate(brief.fields[0]?.pointIds ?? [])}
            />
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
                    {f.pointIds.length > 0 && (
                      <p className="field-source">
                        Client said:{' '}
                        {f.pointIds
                          .map(quoteOf)
                          .filter(Boolean)
                          .map((q, i) => (
                            <q key={i}>{q}</q>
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
                  <input
                    type="checkbox"
                    className="check-input"
                    checked={d.included}
                    aria-label={`Include deliverable ${i + 1}`}
                    onChange={(e) => setItem('deliverables', d.id, { included: e.target.checked })}
                  />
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
          <OriginalPanel
            className="brief-original"
            text={analysis.clientText}
            points={analysis.points}
            activeIds={activeIds}
            clientName={clientName}
            hint="Tap a field to see where it came from."
          />
        </aside>
      </div>

      <div className="action-bar brief-bar">
        <button type="button" className="btn btn-primary" onClick={() => copy('whatsapp')}>
          Copy for WhatsApp
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => copy('text')}>
          Copy as text
        </button>
        <p className="toast" role="status" aria-live="polite">
          {toast}
        </p>
      </div>
    </section>
  );
}
