/** Vague-word detection. Every match becomes an Unclear point. */

import type { DecisionRef } from './types';

export type VagueGroupKey = 'time' | 'look' | 'comparison' | 'money' | 'size' | 'quality' | 'scope';

export interface VagueGroup {
  key: VagueGroupKey;
  name: string;
  phrases: string[];
  reason: string;
  /** Short line used as the point's statement. */
  statement: string;
  decision: DecisionRef;
}

export const VAGUE_GROUPS: VagueGroup[] = [
  {
    key: 'time',
    name: 'Time',
    phrases: ['asap', 'urgent', 'quickly', 'soon', 'fast', 'next week', 'in a few days', 'bega', 'bega beku', 'jaldi', 'jaldi chahiye'],
    reason: 'No actual date. Ask for the date and the event behind it.',
    statement: 'Timing has no actual date',
    decision: 4,
  },
  {
    key: 'look',
    name: 'Look and feel',
    phrases: ['modern', 'clean', 'simple', 'sleek', 'premium', 'attractive', 'nice', 'cool', 'professional', 'stylish'],
    reason: 'Means different things to each person. Ask for example sites they like.',
    statement: 'Look and feel is a matter of taste',
    decision: 7,
  },
  {
    key: 'comparison',
    name: 'Comparison',
    phrases: ['like amazon', 'like flipkart', 'like swiggy', 'like zomato', 'similar to', 'same as'],
    reason: 'Big apps have hundreds of features. Ask which parts they actually need.',
    statement: 'Compared to another app or site',
    // "like Amazon" leaves what is being built, and why, unclear (checklist item 1)
    decision: 1,
  },
  {
    key: 'money',
    name: 'Money',
    phrases: ['affordable', 'cheap', 'low budget', 'reasonable', 'budget kammi', 'not too costly'],
    reason: 'No number. Ask for a budget range.',
    statement: 'Budget has no number',
    decision: 5,
  },
  {
    key: 'size',
    name: 'Size',
    phrases: ['small', 'basic', 'big', 'few pages', 'some pages', 'a lot of', 'many', 'about', 'around', 'approximately', 'approx', 'roughly'],
    reason: 'No exact count. Ask for the number.',
    statement: 'Size has no exact count',
    decision: 'other',
  },
  {
    key: 'quality',
    name: 'Quality',
    phrases: ['user-friendly', 'user friendly', 'easy to use', 'fast loading', 'responsive', 'secure', 'seo friendly', 'seo-friendly'],
    reason: "Can't be checked as written. Ask what \"done\" looks like for it.",
    statement: "Quality goal can't be checked as written",
    decision: 'other',
  },
  {
    key: 'scope',
    name: 'Scope hints',
    phrases: ['etc', 'and so on', 'everything', 'all features', 'full', 'complete', 'maybe', 'later'],
    reason: 'Leaves the list open. Ask what is in and what is out for now.',
    statement: 'Scope is left open',
    decision: 3,
  },
];

/** Size words that are vague only when they describe the project ("small website"), not other nouns ("small gym"). */
export const PROJECT_SIZE_WORDS = new Set(['small', 'basic', 'big']);
const PROJECT_AFTER =
  /^\s+(?:(?:and|,)\s+[\p{L}-]+\s+)?(?:(?:simple|modern|online|e-?commerce|mobile|web|new|static|one|single|\d+)[\s-]+)?(?:website|web\s+site|site|web\s+app|app|landing\s+page|pages?|screens?|store|shop|portfolio|catalogue|catalog|project|blog)(?![\p{L}])/iu;
/** "same as our old site": the comparison quote runs on to what is compared, up to 5 words. */
const COMPARE_PHRASES = new Set(['same as', 'similar to']);
// spaces and tabs only (never a newline) and no full stops, so the quote never runs into the next sentence or line
const COMPARE_OBJECT = /^[ \t]+(?:[\p{L}\p{N}'’-]+[ \t]+){0,4}?[\p{L}\p{N}'’-]*?(?:site|website|app|store|shop|page|one|design)(?![\p{L}\p{N}])|^[ \t]+[\p{L}\p{N}'’-]+(?:[ \t]+[\p{L}\p{N}'’-]+)?/iu;
const COMPARE_STOP = /\s+(?:but|with|and|so|because|except|plus)(?![\p{L}])[\s\S]*$/iu;

/** "nice" is vague only when it describes the look: "nice design", "nice and clean look", "looks nice", "should look nice". */
const NICE_LOOK_AFTER =
  /^(?:\s+(?:and|,)\s+[\p{L}-]+)?\s+(?:design|designs|look|looks|looking|layout|feel|colou?rs?|theme|style|ui|website|web\s+site|site|page|pages|app|logo|fonts?)(?![\p{L}])/iu;
const NICE_LOOK_BEFORE = /(?<![\p{L}])(?:look|looks|looking|feel|feels|feeling|design\s+(?:is|should\s+be|must\s+be))\s+(?:(?:very|really|quite|so|clean\s+and|simple\s+and)\s+)?$/iu;

/** "everything" that is not about scope: "I will approve everything myself", "my wife decides everything", "everything is fine". */
const EVERYTHING = new Set(['everything', 'all features']);
const NOT_SCOPE_BEFORE =
  /(?<![\p{L}])(?:approv(?:e|es|ing)|decid(?:e|es|ing)|finali[sz](?:e|es|ing)|sign(?:s|ing)?\s+off(?:\s+on)?|confirm(?:s|ing)?|check(?:s|ing)?|review(?:s|ing)?|handl(?:e|es|ing)|manag(?:e|es|ing)|thanks\s+for)\s+$/iu;
const NOT_SCOPE_AFTER = /^\s+(?:(?:else\s+)?(?:is|looks|seems|sounds)\s+(?:fine|ok|okay|good|great|clear|perfect)|myself)(?![\p{L}])/iu;

/** Words that only count as vague when a number follows ("about 200", "around 15k"). */
const APPROX_WORDS = new Set(['about', 'around', 'approximately', 'approx', 'roughly']);

export interface VagueMatch {
  group: VagueGroup;
  /** Phrase from the list that matched (lower case). */
  phrase: string;
  /** The client's exact words. */
  quote: string;
  start: number;
  end: number;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+');
}

const NUMBER_AFTER = /^\s+((?:₹|rs\.?|inr)\s?)?\d[\d,.]*(?:\s?-\s?\d[\d,.]*)?(\s?(?:k|lakhs?|l)\b)?(\s+[a-z]+)?/i;

/** Find all vague words/phrases. Longer phrases win ("next week" inside "by next week" is flagged once). */
export function findVagueMatches(text: string): VagueMatch[] {
  const found: VagueMatch[] = [];
  for (const group of VAGUE_GROUPS) {
    for (const phrase of group.phrases) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase)}(?![\\p{L}\\p{N}])`, 'giu');
      for (const m of text.matchAll(re)) {
        const start = m.index;
        let end = start + m[0].length;
        if (PROJECT_SIZE_WORDS.has(phrase) && !PROJECT_AFTER.test(text.slice(end))) continue;
        // "nice design", "looks nice": about the look; "WhatsApp button would be nice": a wish, not vague design
        if (phrase === 'nice' && !NICE_LOOK_AFTER.test(text.slice(end)) && !NICE_LOOK_BEFORE.test(text.slice(0, start))) continue;
        // "too many photos" is a complaint, "how many" a question: not a size
        if (phrase === 'many' && /(?<![\p{L}])(?:too|so|how|as)\s+$/iu.test(text.slice(0, start))) continue;
        if (EVERYTHING.has(phrase) && (NOT_SCOPE_BEFORE.test(text.slice(0, start)) || NOT_SCOPE_AFTER.test(text.slice(end)))) continue;
        if (COMPARE_PHRASES.has(phrase)) {
          const obj = COMPARE_OBJECT.exec(text.slice(end));
          if (obj) end += obj[0].replace(COMPARE_STOP, '').replace(/[\s.,;:!?]+$/, '').length;
        }
        if (APPROX_WORDS.has(phrase)) {
          const after = NUMBER_AFTER.exec(text.slice(end));
          if (!after) continue;
          // "about 200 products": keep the noun; "around 15k": unit already ends the quantity
          end += after[3] && !after[2] ? after[0].length : after[0].length - (after[3]?.length ?? 0);
        }
        found.push({ group, phrase, quote: text.slice(start, end), start, end });
      }
    }
  }
  // longest first, then keep only non-overlapping
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: VagueMatch[] = [];
  for (const m of found) {
    if (kept.some((k) => m.start < k.end && k.start < m.end)) continue;
    kept.push(m);
  }
  return kept.sort((a, b) => a.start - b.start);
}
