import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly } from './analyze';
import { buildBrief, CLOSING_LINE, fieldText, formatBrief, TBC, type Brief } from './brief';
import { EXAMPLES } from './examples';
import { clientLines, guessClient, looksLikeThread, parseThread } from './threadCleanup';

function brief(id: number) {
  let text = EXAMPLES[id - 1].text;
  if (looksLikeThread(text)) {
    const t = parseThread(text);
    text = clientLines(t, guessClient(t)!);
  }
  const analysis = analyzeRulesOnly(text);
  return { analysis, brief: buildBrief(analysis) };
}

const field = (b: Brief, label: string) => b.fields.find((f) => f.label === label)!;

describe('buildBrief', () => {
  it('fills fields only from Confirmed points, in every example', () => {
    for (const ex of EXAMPLES) {
      const { analysis, brief: b } = brief(ex.id);
      const confirmedIds = new Set(analysis.points.filter((p) => p.label === 'Confirmed').map((p) => p.id));
      for (const f of b.fields) {
        expect(f.pointIds.every((id) => confirmedIds.has(id)), `${ex.id} ${f.label}`).toBe(true);
        if (!f.pointIds.length) expect(f.value, `${ex.id} ${f.label}`).toBe('');
      }
      for (const d of b.deliverables) expect(d.pointIds.every((id) => confirmedIds.has(id))).toBe(true);
    }
  });

  it('detailed request: fields filled, the rest To be confirmed', () => {
    const { brief: b } = brief(3);
    expect(field(b, 'Project').value).toBe('Website for our dental clinic');
    expect(field(b, 'Pages').value).toMatch(/5 pages; Home, About, Services, Gallery, Contact/);
    expect(field(b, 'Features').value).toMatch(/Contact form should email our reception/);
    expect(field(b, 'Deadline').value).toBe('by 10 Jan');
    expect(field(b, 'Budget').value).toBe('₹18,000');
    expect(field(b, 'Content').value).toMatch(/20 Dec/);
    expect(field(b, 'Approval').value).toMatch(/Dr\. Rao/);
    expect(field(b, 'Revisions').value).toBe('Two rounds of revisions');
    for (const label of ['Design', 'Done when', 'Domain & hosting', 'Support']) expect(field(b, label).value).toBe('');
    expect(b.title).toBe('Website for our dental clinic');
    expect(b.deliverables.map((d) => d.text)).toEqual([
      'Website for our dental clinic',
      'Home page',
      'About page',
      'Services page',
      'Gallery page',
      'Contact page',
      'Contact form should email our reception',
    ]);
    expect(b.questions.length).toBeLessThanOrEqual(3);
  });

  it('vague request: only the project is filled', () => {
    const { brief: b } = brief(1);
    expect(b.fields.filter((f) => f.value).map((f) => f.label)).toEqual(['Project']);
    expect(b.questions).toHaveLength(5);
  });

  it('vague words never reach the brief', () => {
    const { brief: b } = brief(2);
    const all = formatBrief(b, 'text').split(/\nQUESTIONS\n/)[0];
    expect(all).not.toMatch(/amazon|affordable|next week|simple/i);
    expect(field(b, 'Features').value).toBe('');
  });

  it('negation: login and payments are listed as not included, never as features', () => {
    const { brief: b } = brief(4);
    expect(field(b, 'Features').value).toBe('People will just WhatsApp me to book');
    expect(b.notIncluded.map((x) => x.text)).toEqual(['No customer login / accounts', 'No online payments']);
  });

  it('meeting notes: languages go to Other details and deliverables; budget stays To be confirmed', () => {
    const { brief: b } = brief(10);
    expect(field(b, 'Other details').value).toMatch(/Kannada and English/);
    expect(b.deliverables.map((d) => d.text)).toContain('Site content in Kannada and English');
    expect(field(b, 'Budget').value).toBe('');
  });
});

describe('formatBrief', () => {
  const { brief: b } = brief(3);

  it('WhatsApp: *bold* headings, no tables, questions end with the closing line', () => {
    const out = formatBrief(b, 'whatsapp');
    expect(out.startsWith('*Brief: Website for our dental clinic*')).toBe(true);
    expect(out).toMatch(/^\*Budget:\* ₹18,000$/m);
    expect(out).toMatch(/^\*Design:\* To be confirmed$/m);
    expect(out).toMatch(/^\*Deliverables\*$/m);
    expect(out).toMatch(/^• Home page$/m);
    expect(out).toMatch(/^\*Questions\*$/m);
    expect(out).not.toMatch(/\|/);
    expect(out.trimEnd().endsWith(CLOSING_LINE)).toBe(true);
  });

  it('plain text: no asterisks', () => {
    const out = formatBrief(b, 'text');
    expect(out).not.toMatch(/\*/);
    expect(out).toMatch(/^Budget: ₹18,000$/m);
    expect(out).toMatch(/^- Home page$/m);
    expect(out).toMatch(/^1\. /m);
    expect(out.trimEnd().endsWith(CLOSING_LINE)).toBe(true);
  });

  it('uses the edited values: cleared fields become To be confirmed, unticked deliverables are left out', () => {
    const edited: Brief = {
      ...b,
      title: 'Dental site',
      fields: b.fields.map((f) => (f.label === 'Budget' ? { ...f, value: '' } : f.label === 'Design' ? { ...f, value: 'Blue and white' } : f)),
      deliverables: b.deliverables.map((d) => (d.text === 'Gallery page' ? { ...d, included: false } : d)),
      questions: [...b.questions, { id: 'new', text: 'Do you want a Kannada version?', included: true, pointIds: [] }],
    };
    const out = formatBrief(edited, 'text');
    expect(out).toMatch(/^BRIEF: Dental site$/m);
    expect(out).toMatch(new RegExp(`^Budget: ${TBC}$`, 'm'));
    expect(out).toMatch(/^Design: Blue and white$/m);
    expect(out).not.toMatch(/Gallery page/);
    expect(out).toMatch(/Kannada version\?\n\nPlease reply OK/);
  });

  it('leaves out the closing line when there are no questions', () => {
    const out = formatBrief({ ...b, questions: [] }, 'whatsapp');
    expect(out).not.toMatch(/Please reply OK/);
  });
});

describe('fieldText', () => {
  it('turns AI sentences into short brief values', () => {
    expect(fieldText({ statement: 'Deadline is in 2 weeks.' })).toBe('In 2 weeks');
    expect(fieldText({ statement: 'The budget is ₹18,000.' })).toBe('₹18,000');
    expect(fieldText({ statement: 'Budget: ₹18,000' })).toBe('₹18,000');
    expect(fieldText({ statement: 'Website is for yoga classes.' })).toBe('Website is for yoga classes');
    expect(fieldText({ statement: 'Dr. Rao gives final approval' })).toBe('Dr. Rao gives final approval');
  });
});
