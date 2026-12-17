/**
 * Does an Excluded point ("skip the insta thing", "remove booking") talk about the same feature as another
 * point ("maybe instagram feed", "reserve a table")? Known features are compared by what they are
 * (featureKeys); anything else by its words, so features only the AI named can be dropped too.
 */

import { readable } from './negation';
import { featureKeys } from './ruleEngine';
import { fixTypos, nearlySame } from './typos';
import type { Point } from './types';

const FILLER = new Set(
  (
    'a an the our my your their this that those these some any all and or of for to in on with it is are be not no dont don\'t need needed want wanted required ' +
    'skip drop remove leave out scrap cancel forget about exclude add have include now later phase thing things part parts stuff bit idea section sections feature features ' +
    'option options page pages button form online website site app simple please actually also maybe client unsure'
  ).split(' '),
);

const stem = (w: string) => (w.length > 3 ? w.replace(/(?:ies)$/, 'y').replace(/(?<=[^s])s$/, '') : w);

/** The words that name something: "No need for the events calendar" -> event, calendar. */
export function nameWords(text: string): string[] {
  const words = fixTypos(text).text.toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{M}\d'-]+/gu) ?? [];
  return [...new Set(words.filter((w) => !FILLER.has(w)).map(stem))];
}

/** What an Excluded point takes out. Rule drops say it in the statement ("No events calendar for now"). */
const droppedName = (e: Point) => (e.source === 'rule' ? e.statement.replace(/^No\s+/i, '').replace(/:\s*later phase$|\s+for now$/i, '') : e.statement);

const allIn = (some: string[], of: string[]) => some.length > 0 && some.every((w) => of.some((o) => nearlySame(w, o)));

/** True when the Excluded point `e` is about the feature the point `p` names. */
export function sameFeature(e: Point, p: Point): boolean {
  const ke = featureKeys(readable(e));
  const kp = featureKeys(readable(p));
  if (ke.some((k) => kp.includes(k))) return true;
  if (ke.length && kp.length) return false;
  const words = nameWords(readable(p));
  // all the words of one in the other: "the calendar" / "an events calendar"
  return droppedName(e).split(/,|\band\b/).some((part) => allIn(nameWords(part), words)) || (words.length <= 4 && allIn(words, nameWords(readable(e))));
}

/**
 * A statement that names several things, without the one the client dropped: "Features include photos, a
 * map, and an enquiry form" -> "Features include photos and an enquiry form". Null when nothing else is
 * left; the same text when it does not name the dropped thing.
 */
export function cutFeature(statement: string, e: Point): string | null {
  const is = (quote: string) => sameFeature(e, { id: '', label: 'Confirmed', decision: 3, statement: quote, quote, source: 'ai' });
  if (!is(statement)) return statement;
  const parts = statement.replace(/\.$/, '').split(/\s*,\s*(?:and\s+)?|\s+(?:and|&|\+|plus)\s+/i);
  if (parts.length < 2) return null;
  const lead = /^.*?(?<![\p{L}])(?:includes?|including|with|for|requires|needs|has|have|are)\s+(?:sections\s+for\s+)?/iu.exec(parts[0])?.[0] ?? '';
  const items = [parts[0].slice(lead.length), ...parts.slice(1)].filter((x) => x.trim() && !is(x));
  if (!items.length || items.length === parts.length) return null;
  return lead + (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]);
}

/** True when the Excluded point `e` takes out the page `name` ("gallery", "events"); "no contact form" keeps "contact". */
export function dropsPage(e: Point, name: string): boolean {
  const words = nameWords(name);
  if (!words.length) return false;
  const ke = featureKeys(readable(e)).filter((k) => !k.endsWith('form'));
  if (featureKeys(name).some((k) => ke.includes(k))) return true;
  if (/(?<![\p{L}])form(?![\p{L}])/iu.test(e.quote)) return false;
  return droppedName(e).split(/,|\band\b/).some((part) => {
    const d = nameWords(part);
    return d.length === words.length && allIn(d, words);
  });
}
