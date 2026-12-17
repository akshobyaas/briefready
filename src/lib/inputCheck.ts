/** Input checks done in the browser before any analysis (no AI call when they fail). */

import { hasNativeScript } from './negation';
import type { Analysis } from './types';

export const MIN_CHARS = 10;
export const MAX_CHARS = 5000;

/**
 * Returns a message for the user, or null when the text can be reviewed. `what` names the text in the
 * message: the client's request, or a client reply.
 */
export function checkInput(text: string, what: 'request' | 'reply' = 'request'): string | null {
  const noun = what === 'reply' ? "the client's reply" : "the client's message";
  const t = text.trim();
  if (!t) return `Paste ${noun} first.`;
  if (t.length < MIN_CHARS) return `That's too short to review. Paste ${noun} in full (at least ${MIN_CHARS} characters).`;
  if (text.length > MAX_CHARS) {
    return `That's over ${MAX_CHARS.toLocaleString('en-IN')} characters. Paste only the part with ${what === 'reply' ? "the client's reply" : "the client's request"}.`;
  }
  // emoji, numbers or symbols only: nothing to read
  if (!/\p{L}[\p{L}\p{M}]/u.test(t)) return `There are no words to read here. Paste ${noun} as text, in any language.`;
  return null;
}

/**
 * Whether the AI should read the text: yes, unless the rules found nothing in it. Text in Hindi, Kannada or another
 * script always goes to the AI, because the rules only read English letters.
 */
export function worthAiCall(analysis: Analysis): boolean {
  return !looksEmpty(analysis) || hasNativeScript(analysis.clientText);
}

/** True when a review found nothing at all: no point, and no decision even mentioned (gibberish, small talk). */
export function looksEmpty(analysis: Analysis): boolean {
  return analysis.points.length === 0 && analysis.decisions.every((d) => d.status === 'missing');
}

export const NOTHING_FOUND =
  "No project details were found in this text. Check that it is the client's request, or press Try an example to see how it works.";

/** Private mode with text the rules cannot read. */
export const NATIVE_NEEDS_AI = 'The built-in rules only read English letters. Turn off Private mode to have the AI read Hindi, Kannada and other scripts.';

export const NOTHING_FOUND_REPLY = "Nothing about the project was found in this reply. Check that it is the client's answer.";
