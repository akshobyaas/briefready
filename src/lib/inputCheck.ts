/** Input checks done in the browser before any analysis (no AI call when they fail). */

export const MIN_CHARS = 10;
export const MAX_CHARS = 5000;

/** Returns a message for the user, or null when the text can be reviewed. */
export function checkInput(text: string): string | null {
  const t = text.trim();
  if (!t) return "Paste the client's message first.";
  if (t.length < MIN_CHARS) return `That's too short to review. Paste the full message (at least ${MIN_CHARS} characters).`;
  if (text.length > MAX_CHARS) return `That's over ${MAX_CHARS.toLocaleString('en-IN')} characters. Paste only the part with the client's request.`;
  return null;
}
