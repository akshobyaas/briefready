export type Label = 'Confirmed' | 'Unclear' | 'Excluded';

/** Checklist item number 1-12, or "other" when the point is not one of the 12 decisions. */
export type DecisionRef = number | 'other';

/** One finding about the client's request. Every point carries the client's exact words. */
export interface Point {
  id: string;
  label: Label;
  decision: DecisionRef;
  statement: string;
  /** The client's exact words, copied from their text. */
  quote: string;
  /** Unclear only: why it is unclear. */
  reason?: string;
  /** Unclear only: one client-friendly question. */
  question?: string;
  source: 'rule' | 'ai';
  /** Rule point carrying its own check (contradiction, tight deadline): always kept when merging. */
  sticky?: boolean;
  /** Rule warning that sits alongside a Confirmed point (tight deadline) instead of replacing it. */
  warning?: boolean;
  /** Rule Excluded point: the client took this out ("skip the gallery for now, we will add it later"). */
  drop?: boolean;
  /** Decision 1: what the client's business is ("a small cafe called Bean There"), not what is being built. */
  business?: boolean;
  /** Which message the quote comes from: 0 (or absent) for the original request, 1-5 for client replies. */
  msg?: number;
  /** Client replies only: the number of the sent question this point answers (numbered replies). */
  answer?: number;
  /** A confirmed finish line: the key of its template (see finishLines.ts). */
  finish?: string;
}

export type Affects = 'Price' | 'Timeline' | 'Scope';

export interface ChecklistItem {
  id: number;
  title: string;
  /** Short name used in the brief, e.g. "Pages". */
  short: string;
  affects: Affects[];
  blocker: boolean;
  question: string;
}

/** changed: a client reply contradicts an earlier confirmed value, and the user has not picked one yet. */
export type DecisionStatus = 'settled' | 'unclear' | 'mentioned' | 'missing' | 'changed';

export interface DecisionState {
  item: ChecklistItem;
  status: DecisionStatus;
  points: Point[];
}

export interface Question {
  id: string;
  text: string;
  decision: DecisionRef;
  blocker: boolean;
  /** unclear: the client said something vague; mentioned: brought up but not settled; missing: never mentioned. */
  kind: 'unclear' | 'mentioned' | 'missing';
  /** Unclear questions: the point the question is about (so a numbered answer can settle it). */
  pointId?: string;
}

export interface Analysis {
  clientText: string;
  points: Point[];
  decisions: DecisionState[];
  missing: ChecklistItem[];
  settledCount: number;
  ready: boolean;
  questions: Question[];
  /** Sentences that looked like instructions to the tool and were ignored. */
  ignored: string[];
  mode: 'rules' | 'ai';
}

/** A message shown above the review (how it was made, AI fallback, ignored instructions). */
export interface Notice {
  text: string;
  /** Shown in warning colours (e.g. the AI failed and the rules took over). */
  warn?: boolean;
  /** Offer a "Try AI review again" button (the AI review was unavailable). */
  retry?: boolean;
  /** The AI is still improving this result. */
  pending?: boolean;
}
