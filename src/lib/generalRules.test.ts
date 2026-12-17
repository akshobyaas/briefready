/** The general rule behind each preview bug, checked on wording that is not in the pairs. */
import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { buildBrief, snapshotQuestions } from './brief';
import { verifyPoints } from './evidence';
import { worthAiCall } from './inputCheck';
import { combine, toMessage } from './project';
import { analyzeReply } from './reply';
import type { Point } from './types';
import { fixTypos } from './typos';

const status = (text: string, id: number) => analyzeRulesOnly(text).decisions.find((d) => d.item.id === id)!.status;
const ai = (partial: Partial<Point>[]): Point[] =>
  partial.map((p, i) => ({ id: `a${i + 1}`, label: 'Confirmed', decision: 'other', statement: p.quote ?? '', quote: '', source: 'ai', ...p }) as Point);

function reply(request: string, text: string) {
  const m0 = toMessage(0, request, analyzeRulesOnly(request));
  const sent = snapshotQuestions(buildBrief(combine([m0]).analysis));
  const r = analyzeReply(text, sent, null);
  const view = combine([m0, toMessage(1, text, r.analysis, { sent, numbered: r.numbered })]);
  return { view, sent, brief: buildBrief(view.analysis), field: (l: string) => buildBrief(view.analysis).fields.find((f) => f.label === l)?.value ?? '' };
}

describe('go-live date written as a day', () => {
  it.each(['site must be ready by 15th', 'has to be live by the 3rd', 'get it done by 22nd', 'we want it ready before 9th March', 'should be up before 12 april'])('%s', (s) => {
    expect(status(`Need a website for my bakery. ${s}.`, 4)).toBe('settled');
  });
  it('keeps the event next to the deadline', () => {
    const b = buildBrief(analyzeRulesOnly('Website for my salon. Opening on 4 May so it must be live by 1st.'));
    const deadline = b.fields.find((f) => f.label === 'Deadline')!.value;
    expect(deadline).toMatch(/1st/);
    expect(deadline).toMatch(/4 May/);
  });
  it('an event date alone is not a go-live date', () => {
    expect(status('Website for my salon. Opening on 4 May.', 4)).toBe('unclear');
  });
});

describe('questions about features', () => {
  it('asks about the unsure item only', () => {
    const qs = analyzeRulesOnly('Website for my gym with a contact form and online booking. Maybe a blog. No login.').questions.map((q) => q.text ?? String(q)).join('\n');
    expect(qs).toMatch(/Do you want (the |a )?blog in the first version\?/);
    expect(qs).not.toMatch(/Which of these do you need/);
  });
});

describe('dropping a feature in loose words', () => {
  const R = 'Website for my salon with photo gallery, location map, instagram feed and people should be able to reserve a slot. Budget 20k.';
  it.each([
    ['drop that insta part', /insta/i],
    ['no need for the map', /map/i],
    ['remove booking', /reserve|booking/i],
    ['forget the gallery', /gallery/i],
    ['leave out the instagram stuff', /insta/i],
  ])('%s', (text, gone) => {
    const r = reply(R, text);
    expect(r.field('Features')).not.toMatch(gone);
    expect(r.view.analysis.points.some((p) => p.label === 'Excluded' && p.decision === 3)).toBe(true);
    // the other features stay
    expect(r.field('Features').split(';').length).toBeGreaterThanOrEqual(2);
  });
});

describe('reference sites are design', () => {
  it.each(['like the zara website', 'inspired by the titan site', 'same style as cred app', 'similar to the lenskart website'])('%s', (s) => {
    const a = analyzeRulesOnly(`Website for my salon. Design should be ${s}.`);
    expect(a.points.some((p) => p.decision === 7 && p.label === 'Confirmed')).toBe(true);
    expect(a.points.filter((p) => p.decision === 1).map((p) => p.quote).join()).not.toMatch(/zara|titan|cred|lenskart/);
  });
  it('re-files an AI point that puts it under Project, once', () => {
    const t = 'Website for my salon. It should be like the zara website.';
    const { analysis } = analyzeWithAi(t, ai([{ decision: 1, quote: 'like the zara website' }, { decision: 7, quote: 'like the zara website' }]));
    expect(analysis.points.filter((p) => /zara/.test(p.quote)).map((p) => p.decision)).toEqual([7]);
  });
});

describe('a dropped page', () => {
  it('asks which pages are left, and "yes" settles it', () => {
    const first = 'Website for my gym. 4 pages: home, plans, blog, contact.';
    const r = reply('Website for my gym. 4 pages: home, plans, blog, contact.', 'skip the blog');
    expect(r.view.analysis.decisions[1].status).toBe('unclear');
    expect(r.brief.questions.map((q) => q.text)).toContain('So 3 pages: home, plans, contact?');
    const sent = snapshotQuestions(r.brief);
    expect(sent[0].text).toMatch(/^So 3 pages/);
    const m0 = toMessage(0, first, analyzeRulesOnly(first));
    const m1 = toMessage(1, 'skip the blog', analyzeReply('skip the blog', [], null).analysis);
    const text = '1. yes\n2. 10 June';
    const answer = analyzeReply(text, sent, null);
    const view = combine([m0, m1, toMessage(2, text, answer.analysis, { sent, numbered: answer.numbered })]);
    expect(view.analysis.decisions[1].status).toBe('settled');
    expect(buildBrief(view.analysis).fields.find((f) => f.label === 'Pages')!.value).toMatch(/3 pages: home, plans, contact/);
  });
});

describe('Hindi and Kannada script', () => {
  it('goes to the AI', () => {
    expect(worthAiCall(analyzeRulesOnly('मुझे वेबसाइट चाहिए, बजट 20 हजार'))).toBe(true);
    expect(worthAiCall(analyzeRulesOnly('ನಮ್ಮ ಅಂಗಡಿಗೆ ವೆಬ್‌ಸೈಟ್ ಬೇಕು'))).toBe(true);
  });
  it('drops quotes that are not there, and keeps a "no" inside its own sentence', () => {
    const t = 'मेनू चाहिए। लॉगिन नहीं चाहिए। बजट 20 हजार है।';
    const { kept, dropped } = verifyPoints(ai([{ decision: 3, quote: 'मेनू चाहिए।' }, { decision: 5, quote: 'बजट 20 हजार है।' }, { decision: 3, quote: 'ब्लॉग चाहिए' }]), t);
    expect(kept.map((p) => p.label)).toEqual(['Confirmed', 'Confirmed']);
    expect(dropped).toHaveLength(1);
  });
});

describe('what the live AI got slightly wrong', () => {
  it('a different mark at the end of a quote does not lose the point', () => {
    const t = 'गैलरी हटा दो। 10 मार्च तक तैयार चाहिए। Budget 20k';
    const { kept, dropped } = verifyPoints(ai([{ label: 'Excluded', decision: 3, quote: 'गैलरी हटा दो。' }, { decision: 4, quote: '10 मार्च तक तैयार चाहिए。' }, { decision: 5, quote: 'Budget 30k.' }]), t);
    expect(kept.map((p) => p.quote)).toEqual(['गैलरी हटा दो', '10 मार्च तक तैयार चाहिए']);
    expect(dropped).toHaveLength(1);
  });
  it.each(['Rakhi se pehle live hona chahiye', 'live before the Onam festival', 'ready before Eid'])('a festival without a date is not a deadline: %s', (quote) => {
    const { analysis } = analyzeWithAi(`Need a website for my shop. ${quote}.`, ai([{ decision: 4, quote }]));
    expect(analysis.decisions[3].status).toBe('unclear');
  });
  it('a month the client did not write is not added to the deadline', () => {
    const quote = 'Site must go live on or before the 10th.';
    const deadline = (statement: string, q = quote) => analyzeWithAi(`For my clinic. ${q}`, ai([{ decision: 4, quote: q, statement }])).analysis.points.find((p) => p.decision === 4)!.statement;
    expect(deadline('Live by the 10th of the current month')).toBe('Deadline: Site must go live on or before the 10th');
    expect(deadline('Live by 10 January 2027')).not.toMatch(/January|2027/);
    expect(deadline('Live by 10 January', 'Must go live by 10 jan.')).toBe('Live by 10 January');
  });
  it('the AI calling the page count unclear does not hide the question about the pages left', () => {
    const text = '5 pages. home, courses, fees, gallery, contact. hmm forget the gallery actually.';
    const r = analyzeReply(text, [], ai([
      { label: 'Unclear', decision: 2, quote: text, statement: 'Page count unclear', question: 'How many?' },
      { label: 'Excluded', decision: 3, quote: 'forget the gallery' },
    ]));
    const t = 'Website for my driving school.';
    const view = combine([toMessage(0, t, analyzeRulesOnly(t)), toMessage(1, text, r.analysis, { sent: [], numbered: false })]);
    expect(view.analysis.questions[0].text).toBe('So 4 pages: home, courses, fees, contact?');
  });
  it('a date in another script stays Confirmed', () => {
    const { analysis } = analyzeWithAi('वेबसाइट 10 मार्च तक तैयार चाहिए।', ai([{ decision: 4, quote: '10 मार्च तक तैयार चाहिए।', statement: 'Ready by 10 March' }]));
    expect(analysis.decisions[3].status).toBe('settled');
  });
});

describe('spelling', () => {
  it('reads common misspellings but leaves real words alone', () => {
    expect(fixTypos('need a webiste for my bussiness').text).toBe('need a website for my business');
    expect(fixTypos('Patients can pay').text).toBe('Patients can pay');
  });
});
