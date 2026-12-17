import { useState } from 'react';
import { AI_WAIT_MS } from '../lib/aiClient';
import { EXAMPLES } from '../lib/examples';
import { MAX_CHARS } from '../lib/inputCheck';
import type { Thread } from '../lib/threadCleanup';

interface Props {
  text: string;
  onTextChange: (text: string) => void;
  privateMode: boolean;
  onPrivateModeChange: (value: boolean) => void;
  thread: Thread | null;
  client: string | null;
  onClientChange: (speaker: string) => void;
  error: string | null;
  /** True while the AI review is running. */
  busy: boolean;
  onReview: () => void;
}

export default function PasteScreen(props: Props) {
  const { text, onTextChange, privateMode, onPrivateModeChange, thread, client, onClientChange, error, busy, onReview } = props;
  const [showExamples, setShowExamples] = useState(false);
  const count = text.length;

  return (
    <section className="screen paste-screen" aria-labelledby="paste-title">
      <h1 id="paste-title" className="screen-title">
        Turn a vague client request into a clear brief
      </h1>
      <p className="lede">
        See what the client confirmed, what is unclear, what is missing, and what to ask next. Nothing is made up: every point quotes
        the client's own words.
      </p>

      <form
        className="paste-form"
        onSubmit={(e) => {
          e.preventDefault();
          onReview();
        }}
      >
        <label htmlFor="request" className="field-label">
          Client request
        </label>
        <textarea
          id="request"
          className="request-input"
          placeholder="Paste client message, WhatsApp thread or call notes"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          rows={9}
          aria-describedby="request-help"
          aria-invalid={error ? true : undefined}
        />
        <div id="request-help" className={`char-count${count > MAX_CHARS ? ' over' : ''}`}>
          {count.toLocaleString('en-IN')} / {MAX_CHARS.toLocaleString('en-IN')} characters
        </div>

        {thread && thread.speakers.length > 0 && (
          <fieldset className="speaker-picker">
            <legend>This looks like a WhatsApp chat. Who is the client?</legend>
            <p className="hint">Timestamps are removed. Only the client's messages count as evidence.</p>
            <div className="chips">
              {thread.speakers.map((s) => {
                const n = thread.messages.filter((m) => m.speaker === s).length;
                return (
                  <label key={s} className={`chip${client === s ? ' chip-on' : ''}`}>
                    <input type="radio" name="client" value={s} checked={client === s} onChange={() => onClientChange(s)} />
                    {s} <span className="chip-count">({n} message{n === 1 ? '' : 's'})</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <label className="toggle">
          <input type="checkbox" checked={privateMode} onChange={(e) => onPrivateModeChange(e.target.checked)} />
          <span className="toggle-track" aria-hidden="true">
            <span className="toggle-thumb" />
          </span>
          <span>
            <strong>Private mode (no AI)</strong>
            <span className="hint block">
              {privateMode
                ? 'Built-in rules only. Nothing leaves your browser, and your project is saved only on this device.'
                : "Off: the client's words are sent to Google Gemini for review (phone numbers and emails are hidden first)."}
            </span>
          </span>
        </label>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy} aria-busy={busy}>
            {busy ? 'Improving with AI…' : 'Review request'}
          </button>
          <button type="button" className="btn btn-ghost" aria-expanded={showExamples} onClick={() => setShowExamples((v) => !v)}>
            Try an example
          </button>
        </div>

        {busy && (
          <p className="progress" role="status">
            <span className="spinner" aria-hidden="true" />
            Improving with AI… (up to {AI_WAIT_MS / 1000} s). The built-in rules result is already shown.
          </p>
        )}

        <p className="hint save-note">Your work is saved in this browser only (never on a server), so you can come back when the client replies.</p>

        {showExamples && (
          <div className="examples" role="list" aria-label="Example requests">
            {EXAMPLES.map((ex) => (
              <button
                key={ex.id}
                type="button"
                role="listitem"
                className="example"
                onClick={() => {
                  onTextChange(ex.text);
                  setShowExamples(false);
                }}
              >
                <span className="example-title">
                  {ex.id}. {ex.title}
                </span>
                <span className="example-text">{ex.text.length > 90 ? ex.text.slice(0, 90) + '…' : ex.text}</span>
              </button>
            ))}
          </div>
        )}
      </form>
    </section>
  );
}
