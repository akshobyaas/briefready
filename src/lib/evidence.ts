/**
 * Evidence checker: every AI point must quote the client's own words.
 * - Quote not found in the client's lines (after normalising) -> point dropped.
 * - Confirmed quote with a negation word within 3 words before it -> changed to Unclear.
 */

import { isNegationWord } from './negation';
import { normalize, normalizeWithMap } from './normalize';
import type { Point } from './types';

export interface EvidenceResult {
  kept: Point[];
  dropped: Point[];
}

const NEGATION_REASON = 'The client used a negative word right before this, so it may mean the opposite.';

/** True when one of the 3 words before the normalised position is a negation word (stops at punctuation). */
function negatedBefore(norm: string, at: number): boolean {
  const before = norm.slice(0, at).trimEnd();
  if (!before) return false;
  const words = before.split(' ');
  for (let k = 0; k < 3 && k < words.length; k++) {
    const word = words[words.length - 1 - k];
    if (/[.!?;:,]$/.test(word)) return false;
    if (isNegationWord(word)) return true;
  }
  return false;
}

export function verifyPoints(points: Point[], clientText: string): EvidenceResult {
  const { norm } = normalizeWithMap(clientText);
  const kept: Point[] = [];
  const dropped: Point[] = [];
  for (const point of points) {
    const q = normalize(point.quote ?? '');
    const at = q ? norm.indexOf(q) : -1;
    if (at < 0) {
      dropped.push(point);
      continue;
    }
    if (point.label === 'Confirmed') {
      // check every occurrence: if any is negated, it is not safe to confirm
      let negated = false;
      for (let i = at; i >= 0; i = norm.indexOf(q, i + 1)) {
        if (negatedBefore(norm, i)) {
          negated = true;
          break;
        }
      }
      if (negated) {
        kept.push({
          ...point,
          label: 'Unclear',
          reason: point.reason ?? NEGATION_REASON,
          question: point.question ?? `Just to check: do you need "${point.quote}", or not?`,
        });
        continue;
      }
    }
    kept.push(point);
  }
  return { kept, dropped };
}
