/**
 * WhatsApp thread cleanup: strips timestamps, detects speakers, and keeps only the client's lines.
 * Handles both export styles:
 *   [09/12, 10:02] Priya: text            (iPhone / copied)
 *   09/12/24, 10:02 - Priya: text         (Android export)
 */

export interface ThreadMessage {
  speaker: string;
  text: string;
}

export interface Thread {
  messages: ThreadMessage[];
  /** Speakers in order of first appearance. */
  speakers: string[];
}

const LINE_RE =
  /^\s*\[?\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)\s*,?\s+(\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?)\s*\]?\s*(?:-\s*)?([^:\n]{1,40}?)\s*:\s?(.*)$/i;
const SYSTEM_LINE_RE = /^\s*\[?\s*\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\s*,?\s+\d{1,2}[:.]\d{2}/;
const SKIP_TEXT_RE = /^<?(?:media omitted|image omitted|video omitted|sticker omitted|audio omitted|gif omitted|document omitted|this message was deleted|you deleted this message)>?$/i;

/** Speakers that are usually the freelancer, not the client. */
const SELF_NAMES = /^(?:me|you|myself|i)$/i;

/** True when the text looks like a WhatsApp thread (at least 2 timestamped "Name: text" lines). */
export function looksLikeThread(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const hits = lines.filter((l) => LINE_RE.test(l)).length;
  return hits >= 2 && hits >= lines.length * 0.5;
}

export function parseThread(text: string): Thread {
  const messages: ThreadMessage[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = LINE_RE.exec(line);
    if (m) {
      const speaker = m[3].trim().replace(/^[~‪-‮‎‏]+/, '').trim();
      messages.push({ speaker, text: m[4].trim() });
    } else if (SYSTEM_LINE_RE.test(line)) {
      continue; // timestamped system line without a speaker ("Messages are end-to-end encrypted")
    } else if (line.trim() && messages.length) {
      // continuation of the previous message
      const last = messages[messages.length - 1];
      last.text = last.text ? `${last.text}\n${line.trim()}` : line.trim();
    }
  }
  const cleaned = messages.filter((m) => m.text && !SKIP_TEXT_RE.test(m.text));
  const speakers: string[] = [];
  for (const m of cleaned) if (!speakers.includes(m.speaker)) speakers.push(m.speaker);
  return { messages: cleaned, speakers };
}

/** Best guess for the client: the first speaker who is not "Me"/"You". */
export function guessClient(thread: Thread): string | null {
  return thread.speakers.find((s) => !SELF_NAMES.test(s)) ?? thread.speakers[0] ?? null;
}

/** The client's messages only, one per line. Only these lines are evidence. */
export function clientLines(thread: Thread, client: string): string {
  return thread.messages
    .filter((m) => m.speaker === client)
    .map((m) => m.text)
    .join('\n');
}

/** True when every speaker in the chat looks like the freelancer ("Me", "You"): no client lines to read. */
export function isOnlySelf(thread: Thread): boolean {
  return thread.speakers.length > 0 && thread.speakers.every((s) => SELF_NAMES.test(s));
}
