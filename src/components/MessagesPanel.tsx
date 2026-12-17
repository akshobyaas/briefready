import { messageLabel } from '../lib/project';
import type { Point } from '../lib/types';
import OriginalPanel from './OriginalPanel';

export interface MessageText {
  index: number;
  text: string;
  clientName: string | null;
}

interface Props {
  messages: MessageText[];
  /** Every point to highlight (each carries the message it came from in `msg`). */
  points: Point[];
  activeIds: string[];
  hint: string;
  className?: string;
}

/** The original request and every client reply, each with its quoted phrases highlighted. */
export default function MessagesPanel({ messages, points, activeIds, hint, className = '' }: Props) {
  return (
    <>
      {messages.map((m) => (
        <OriginalPanel
          key={m.index}
          id={`message-${m.index}`}
          title={m.index === 0 ? 'Original request' : `Client ${messageLabel(m.index).toLowerCase()}`}
          className={className}
          text={m.text}
          points={points.filter((p) => (p.msg ?? 0) === m.index)}
          activeIds={activeIds}
          clientName={m.clientName}
          hint={hint}
        />
      ))}
    </>
  );
}
