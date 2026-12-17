/**
 * Bugs found on the preview with the yoga request and a reply that drops a feature ("skip the gallery
 * for now, we will add it later"), names a reference site and says who approves "everything".
 */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { buildBrief, mergeBrief, NO_EDITS, snapshotQuestions } from './brief';
import { finishLines } from './finishLines';
import { NEW_REQUESTS } from './newRequests';
import { combine, toMessage, type Choice } from './project';
import { analyzeReply, type SentQuestion } from './reply';
import type { Point } from './types';

const T = NEW_REQUESTS.yogaStudio;
const REPLY = `1. 25k final.
2. 4 pages - home, classes, gallery, contact.
3. Something like the cult.fit website, white and green.
Actually skip the gallery for now, we will add it later. I will approve everything myself. 2 rounds of changes is fine.`;
// free text, "leave out", a wife who decides, colours on their own
const VARIANT_A =
  'Budget is 25k final. We need 4 pages: home, classes, gallery and contact. Please leave out the gallery, we can do that after launch. Design similar to the cult.fit website. My wife decides. Two rounds of changes.';
// numbered, the thing before the "not now", "me only", a site name without a dot
const VARIANT_B = `1. 25k final
2. 4 pages - home, classes, gallery, contact
3. It should look like the Nike website, black and white
4. Me only
5. 2 rounds
Gallery not now, will add it later.`;

const ai = (partial: Partial<Point>[]): Point[] =>
  partial.map((p, i) => ({ id: `a${i + 1}`, label: 'Confirmed', decision: 'other', statement: p.quote ?? '', quote: '', source: 'ai', ...p }) as Point);

const first = toMessage(0, T, analyzeRulesOnly(T));
const before = buildBrief(combine([first]).analysis);
const sent = snapshotQuestions(before);

function afterReply(reply: string, aiPoints: Point[] | null = null, choice?: Choice) {
  const ra = analyzeReply(reply, sent, aiPoints);
  const messages = [first, toMessage(1, reply, ra.analysis, { sent, numbered: ra.numbered })];
  let view = combine(messages);
  if (choice) view = combine(messages, { [view.openConflicts[0].id]: choice });
  const brief = buildBrief(view.analysis);
  return { ra, view, brief, points: view.analysis.points, status: (id: number) => view.analysis.decisions.find((d) => d.item.id === id)!.status };
}
const confirmed = (points: Point[], decision: number) => points.filter((p) => p.label === 'Confirmed' && p.decision === decision);

/** What the AI may return for REPLY, with the mistakes seen on the preview. */
const AI_REPLY = ai([
  { decision: 5, quote: '25k final', statement: 'Budget is 25k' },
  { decision: 2, quote: '4 pages - home, classes, gallery, contact', statement: '4 pages: home, classes, gallery, and contact' },
  { decision: 3, quote: 'gallery', statement: 'Gallery' },
  { decision: 3, quote: 'skip the gallery for now', statement: 'Gallery skipped for now' },
  { decision: 1, quote: 'Something like the cult.fit website', statement: 'Website like cult.fit' },
  { label: 'Unclear', decision: 7, quote: 'Something like the cult.fit website, white and green', statement: 'Design like cult.fit', reason: 'Vague', question: 'Which parts?' },
  { label: 'Unclear', decision: 3, quote: 'we will add it later', statement: 'Gallery later', reason: 'Open', question: 'When?' },
  { label: 'Unclear', decision: 8, quote: 'I will approve everything myself', statement: 'Approval', reason: 'Vague', question: 'Everything?' },
  { decision: 9, quote: '2 rounds of changes is fine', statement: '2 rounds of changes' },
]);

describe.each([
  ['the reported reply, rules only', REPLY, null],
  ['the reported reply, with AI', REPLY, AI_REPLY],
  ['variant A: free text', VARIANT_A, null],
  ['variant B: numbered', VARIANT_B, null],
] as const)('yoga reply that drops the gallery: %s', (_name, reply, aiPoints) => {
  const r = afterReply(reply, aiPoints as Point[] | null);

  it('shows the gallery as Changed with both quotes, now Excluded', () => {
    expect(r.view.openConflicts).toHaveLength(1);
    const [c] = r.view.openConflicts;
    expect(c.old).toMatchObject({ label: 'Confirmed' });
    expect(c.old.quote).toMatch(/gallery of our studio/i);
    expect(c.new).toMatchObject({ label: 'Excluded', decision: 3, statement: 'Gallery: later phase' });
    expect(c.new.quote).toMatch(/gallery/i);
    expect(c.applied).toBe(true);
    expect(r.points.filter((p) => p.label === 'Excluded' && /gallery/i.test(p.quote))).toHaveLength(1);
  });

  it('takes the gallery out of Features, Pages, deliverables and finish lines, and lists it as not included', () => {
    expect(r.brief.fields.filter((f) => /gallery/i.test(f.value)).map((f) => [f.label, f.value])).toEqual([]);
    expect(r.brief.deliverables.filter((d) => /gallery/i.test(d.text))).toEqual([]);
    expect(finishLines(r.points).map((l) => l.key)).not.toContain('gallery');
    expect(r.brief.notIncluded.map((d) => d.text)).toContain('Gallery: later phase');
    // the other features stay
    expect(r.brief.fields.find((f) => f.decision === 3)!.value).toMatch(/trial class/i);
  });

  // the gallery was one of the 4 pages: the count is asked again, never left contradicting the list
  it('asks about the pages that are left', () => {
    expect(r.status(2)).toBe('unclear');
    expect(r.view.analysis.questions.find((q) => q.decision === 2)!.text).toBe('So 3 pages: home, classes, contact?');
  });

  it('confirms budget, design, approval and revisions', () => {
    expect(confirmed(r.points, 5).map((p) => p.quote).join()).toMatch(/25k/);
    for (const d of [5, 7, 8, 9]) expect([d, r.status(d)]).toEqual([d, 'settled']);
    expect(confirmed(r.points, 9).map((p) => p.quote).join()).toMatch(/2|two/i);
    expect(confirmed(r.points, 7).filter((p) => p.msg === 1)).toHaveLength(1);
    expect(confirmed(r.points, 1).every((p) => p.msg === 0)).toBe(true);
    expect(confirmed(r.points, 11)).toEqual([]);
  });

  it('has no open "later" or "everything" point or question; only the pages are open', () => {
    expect(r.points.filter((p) => p.label === 'Unclear').map((p) => p.decision)).toEqual([2]);
    expect(r.view.analysis.questions.filter((q) => /later|everything|gallery/i.test(q.text))).toEqual([]);
    expect(r.view.analysis.ready).toBe(false);
  });
});

describe('the user can undo a dropped feature', () => {
  it('"keep it" brings the feature back; "leave it out" closes the Changed card', () => {
    const keep = afterReply(REPLY, null, 'old');
    expect(keep.view.openConflicts).toEqual([]);
    expect(keep.brief.fields.find((f) => f.decision === 3)!.value).toMatch(/gallery/i);
    expect(keep.points.some((p) => p.label === 'Excluded' && /gallery/i.test(p.quote))).toBe(false);
    const out = afterReply(REPLY, null, 'new');
    expect(out.view.openConflicts).toEqual([]);
    expect(out.brief.fields.find((f) => f.decision === 3)!.value).not.toMatch(/gallery/i);
  });

  it('removes the dropped deliverable from a list the user edited, and keeps their own items', () => {
    const mine = { ...before, deliverables: [...before.deliverables, { id: 'd-new-1', text: 'Logo', included: true, pointIds: [] }] };
    const merged = mergeBrief(mine, before, afterReply(REPLY).brief, { ...NO_EDITS, deliverables: true });
    const texts = merged.deliverables.map((d) => d.text).join('|');
    expect(texts).toContain('Logo');
    expect(texts).not.toMatch(/gallery/i);
  });

  it('keeps the other features of an earlier AI point that named several', () => {
    const request = analyzeWithAi(T, ai([
      { decision: 1, quote: 'Need a website where people can see class timings and book a trial class. Should have a gallery of our studio', statement: 'Website with class timings, trial booking and a gallery' },
      { decision: 3, quote: 'book a trial class. Should have a gallery of our studio', statement: 'Trial class booking and gallery' },
    ])).analysis;
    const ra = analyzeReply(REPLY, sent, null);
    const brief = buildBrief(combine([toMessage(0, T, request), toMessage(1, REPLY, ra.analysis, { sent })]).analysis);
    expect(JSON.stringify([brief.title, brief.fields.map((f) => f.value), brief.deliverables.map((d) => d.text)])).not.toMatch(/gallery/i);
    expect(brief.fields.find((f) => f.decision === 3)!.value).toMatch(/trial class/i);
  });
});

describe('words that drop a feature', () => {
  const excluded = (t: string) => analyzeRulesOnly(t).points.filter((p) => p.label === 'Excluded').map((p) => p.statement);
  it.each([
    ['Skip the blog.', 'No blog'],
    ['Leave out the blog please.', 'No blog'],
    ['You can leave the blog out.', 'No blog'],
    ["Let's drop the blog.", 'No blog'],
    ['Remove the blog for now.', 'No blog for now'],
    ['Blog not now.', 'No blog for now'],
    ['Blog for now no.', 'No blog for now'],
    ['We will add the blog later.', 'Blog: later phase'],
    ['Skip the blog. We can add it later.', 'Blog: later phase'],
    ['No blog for now, we will add it later.', 'Blog: later phase'],
    ['Skip the blog and the gallery.', 'No blog and gallery'],
    ['Skip the gallery, blog and map for now.', 'No gallery, blog and map for now'],
    ['Skip the contact page.', 'No contact page'],
    ['Leave the blog for later.', 'Blog: later phase'],
    ['No blog for now, maybe later.', 'Blog: later phase'],
  ])('%s', (t, statement) => {
    expect(excluded(t)).toEqual([statement]);
    const a = analyzeRulesOnly(t);
    expect(a.points).toHaveLength(1);
    expect(t).toContain(a.points[0].quote);
  });

  it.each([
    'Customers can remove orders from the cart.',
    'Users should be able to skip the login.',
    'Add and remove bookings from the admin panel.',
    'We take orders out of town.',
    'Leave the menu to me.',
    'Drop us a message on the contact form.',
    "Don't skip the blog.",
    'Should we skip the blog?',
    'Maybe skip the blog.',
    'Maybe a blog later.',
    'We will add photos of our studio later.',
  ])('not a drop: %s', (t) => {
    expect(excluded(t)).toEqual([]);
  });

  it('"don\'t skip the blog" wants the blog', () => {
    expect(analyzeRulesOnly("Don't skip the blog.").points).toMatchObject([{ label: 'Confirmed', decision: 3, statement: 'Blog' }]);
  });

  it('"later" without a dropped feature is still open scope', () => {
    expect(analyzeRulesOnly('Website for my shop. More things later.').points.some((p) => p.label === 'Unclear' && /later/.test(p.quote))).toBe(true);
  });
});

describe('design answers', () => {
  it.each([
    'Something like the cult.fit website.',
    'Design similar to nykaa.com.',
    'Should look like the Nike website, black and white.',
    'Something clean and simple like cult.fit.',
    'White and green.',
    'Mostly navy blue and white please.',
    'Dark theme.',
  ])('settle Design only: %s', (t) => {
    expect(analyzeRulesOnly(t).points.map((p) => [p.label, p.decision])).toEqual([['Confirmed', 7]]);
  });

  it('a big app as a reference settles the design question, but not a request for "a website like Amazon"', () => {
    const q: SentQuestion[] = [{ text: 'Budget?', decision: 5 }, { text: 'Can you share 2-3 websites whose look you like?', decision: 7 }];
    const ra = analyzeReply('1. 20k 2. Something like Amazon', q, null);
    expect(ra.analysis.points.filter((p) => p.answer === 2).map((p) => [p.label, p.decision])).toEqual([['Confirmed', 7]]);
    expect(analyzeRulesOnly('I need a website like Amazon for my shop.').points.some((p) => p.label === 'Unclear' && p.quote === 'like Amazon')).toBe(true);
  });

  it('what is being built stays Project, and product colours are not the design', () => {
    expect(analyzeRulesOnly('Something like a booking website for my clinic.').points.some((p) => p.decision === 7)).toBe(false);
    expect(analyzeRulesOnly('We sell T-shirts in red, blue and green.').points.some((p) => p.decision === 7)).toBe(false);
  });
});

describe('approval answers', () => {
  it.each(['I will approve everything myself.', "I'll approve.", 'My wife decides.', 'My wife will decide everything.', 'I will finalise everything.', 'Ravi has the final say.'])('%s', (t) => {
    expect(analyzeRulesOnly(t).points.map((p) => [p.label, p.decision])).toEqual([['Confirmed', 8]]);
  });

  it('"me only" counts when the approval question was asked', () => {
    const q: SentQuestion[] = [{ text: 'Who approves?', decision: 8 }, { text: 'Budget?', decision: 5 }];
    const find = (s: SentQuestion[]) => analyzeReply('Budget is 20k. Me only.', s, null).analysis.points.filter((p) => p.decision === 8);
    expect(find(q)).toMatchObject([{ label: 'Confirmed', quote: 'Me only' }]);
    expect(find([q[1]])).toEqual([]);
  });

  it('"everything" and "all features" are still vague about scope', () => {
    for (const t of ['The website should have everything.', 'I want all features.', 'We need everything Amazon has.'])
      expect(analyzeRulesOnly(t).points.some((p) => p.label === 'Unclear' && /everything|all features/.test(p.quote)), t).toBe(true);
    expect(analyzeRulesOnly('I will decide the colours later.').points.filter((p) => p.label === 'Confirmed')).toEqual([]);
  });
});
