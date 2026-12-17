import { useEffect, useRef, useState } from 'react';
import { MAX_CHARS } from '../lib/inputCheck';
import { MAX_REPLIES } from '../lib/reply';

interface Props {
  /** Replies added so far. */
  replyCount: number;
  /** Private mode: rules only. */
  privateMode: boolean;
  error: string | null;
  onSubmit: (text: string) => boolean;
  onCancel: () => void;
}

/** Paste the client's answer to the questions. */
export default function ReplyPanel({ replyCount, privateMode, error, onSubmit, onCancel }: Props) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const n = replyCount + 1;

  if (replyCount >= MAX_REPLIES) {
    return (
      <div className="card reply-panel" role="region" aria-label="Add client reply">
        <p className="notice">
          This project already has {MAX_REPLIES} client replies, the most it can hold. Copy the brief, or press <strong>Start new project</strong>.
        </p>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>
          Close
        </button>
      </div>
    );
  }

  return (
    <form
      className="card reply-panel"
      aria-label="Add client reply"
      onSubmit={(e) => {
        e.preventDefault();
        if (onSubmit(text)) setText('');
      }}
    >
      <label htmlFor="reply-input" className="field-label">
        Client reply {n}
      </label>
      <p className="hint">
        Paste what the client answered. Numbered answers ("1. 5 pages 2. under 10k") are matched to the questions you sent, in order.
        {privateMode ? ' Private mode: read with the built-in rules only.' : ''}
      </p>
      <textarea
        id="reply-input"
        ref={ref}
        className="request-input reply-input"
        rows={5}
        value={text}
        placeholder="e.g. 1. Just a catalogue 2. 5 pages 3. Under 10k"
        onChange={(e) => setText(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby="reply-count"
      />
      <div id="reply-count" className={`char-count${text.length > MAX_CHARS ? ' over' : ''}`}>
        {text.length.toLocaleString('en-IN')} / {MAX_CHARS.toLocaleString('en-IN')} characters · reply {n} of {MAX_REPLIES}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary">
          Add reply
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
