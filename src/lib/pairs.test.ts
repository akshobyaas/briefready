/**
 * Request + reply pairs through the whole pipeline: rules only, and with the AI's recorded answers
 * (pairs.ai.json, saved by `PAIRS_CACHE=src/lib/pairs.ai.json npm run pairs -- ai`).
 * The expectations are what a person would write down after reading the two messages.
 */
import { describe, expect, it } from 'vitest';
import { toPoints } from './aiContract';
import { analyzeRulesOnly, analyzeWithAi } from './analyze';
import { buildBrief, snapshotQuestions } from './brief';
import { CAFE, FRESH, PAIRS, type Pair } from './pairs';
import recorded from './pairs.ai.json';
import { combine, toMessage } from './project';
import { analyzeReply } from './reply';

const GENERIC = /Which of these do you need/;
const answers = recorded as unknown as Record<string, Parameters<typeof toPoints>[0]>;
const all = [CAFE, ...PAIRS, ...FRESH];

function run(pair: Pair, ai: boolean) {
  const a1 = ai ? toPoints(answers[`${pair.name}/request`]) : null;
  const a2 = ai ? toPoints(answers[`${pair.name}/reply`]) : null;
  const m0 = toMessage(0, pair.request, a1 ? analyzeWithAi(pair.request, a1).analysis : analyzeRulesOnly(pair.request));
  const view0 = combine([m0]);
  const brief0 = buildBrief(view0.analysis);
  const sent = snapshotQuestions(brief0);
  const reply = analyzeReply(pair.reply, sent, a2);
  const view = combine([m0, toMessage(1, pair.reply, reply.analysis, { sent, numbered: reply.numbered })]);
  return { before: look(view0, brief0), after: look(view, buildBrief(view.analysis)) };
}

function look(view: ReturnType<typeof combine>, brief: ReturnType<typeof buildBrief>) {
  const points = view.analysis.points;
  return {
    points,
    view,
    title: brief.title,
    field: (label: string) => brief.fields.find((f) => f.label === label)?.value ?? '',
    out: points.filter((p) => p.label === 'Excluded').map((p) => `${p.quote} ${p.statement}`).join(' | '),
    status: (id: number) => view.analysis.decisions.find((d) => d.item.id === id)!.status,
    questions: brief.questions.map((q) => q.text),
  };
}

interface Expected {
  /** Fields of the brief after the reply. */
  has: Record<string, RegExp[]>;
  hasNot?: Record<string, RegExp>;
  excluded: RegExp[];
  before?: { ask?: RegExp[]; deadline?: RegExp };
  ask?: RegExp;
  /** Not readable by the rules alone. */
  aiOnly?: boolean;
}

const EXPECTED: Record<string, Expected> = {
  cafe: {
    has: {
      Project: [/cafe/i, /Bean There/], Pages: [/home, menu,? (and )?contact/i], Features: [/map/i, /reserv/i], Deadline: [/15th/], Budget: [/18(k|,000)/],
      Content: [/Kavya/], Design: [/warm brown/, /blue tokai/], Approval: [/I decide/], Revisions: [/2|two/i],
    },
    hasNot: { Project: /tokai/i, Features: /insta|login/i },
    excluded: [/login/i, /insta/i],
    before: { ask: [/Do you want the Instagram feed in the first version\?/], deadline: /15th/ },
  },
  driving: {
    has: { Project: [/driving school/, /Safe Wheels/], Features: [/enquiry form/, /timings/i], Deadline: [/5th feb/i], Budget: [/22(k|,000)/], Content: [/text/, /monday/i], Approval: [/ravi/i] },
    excluded: [/gallery/],
    ask: /^So 4 pages: home, courses, fees, contact\?$/,
  },
  sweets: {
    has: { Project: [/Gupta Sweets/], Pages: [/4 page/], Features: [/online order/i], Deadline: [/8 august|august 8/i], Budget: [/30 hazaar/], Design: [/Haldiram/] },
    hasNot: { Project: /haldiram/i, Features: /payment|upi/i },
    excluded: [/payment/i],
  },
  grooming: {
    has: { Project: [/PawFect/], Pages: [/home, services, contact/i], Features: [/book/i, /price/], Deadline: [/28th/], Budget: [/25,?000/], Design: [/petsworld/], Revisions: [/1 revision/] },
    hasNot: { Project: /petsworld|; site/i, Features: /chat|cart/i, 'Domain & hosting': /./ },
    excluded: [/cart/i, /chat/i],
    before: { ask: [/Do you want (the )?chat in the first version\?/] },
  },
  ngo: {
    has: {
      Project: [/Green Hands/], Pages: [/6 pages/], Features: [/donat/i, /sign-up/i], Deadline: [/1 June/], Budget: [/40,000/], Design: [/earthy brown/],
      Approval: [/Shanta/], 'Domain & hosting': [/greenhands\.org/],
    },
    hasNot: { Features: /calendar/i },
    excluded: [/calendar/i],
  },
  tiffin: {
    has: { Project: [/app/i, /Amma's Kitchen/], Pages: [/login, menu, plan, payment,? (and )?profile/i], Features: [/pay/i], Deadline: [/6 weeks/], Budget: [/70k/], Content: [/logo and photos/] },
    hasNot: { Features: /tracking/i },
    excluded: [/tracking/],
  },
  property: {
    has: { Project: [/property dealer/], Pages: [/home, listings, contact/i], Features: [/form/, /whatsapp/i], Budget: [/15(k|,000)/], Design: [/dark blue and white/i], Approval: [/approve/] },
    hasNot: { Features: /map/i },
    excluded: [/payment/i, /map/i],
  },
  wedding: {
    has: { Project: [/invite website/i], Pages: [/single page/i], Features: [/RSVP/i, /map/i], Deadline: [/20 Jan/], Budget: [/8(k|,000)/], Design: [/pink and gold/], Approval: [/fiance/], Revisions: [/2 rounds/], Content: [/text is ready/i] },
    hasNot: { Features: /gallery/i, Pages: /gallery/i },
    excluded: [/gallery/],
  },
  physio: {
    has: { Project: [/physiotherapy clinic/], Pages: [/home, about, services, book,? (and )?contact/i], Features: [/appointment/], Deadline: [/10th/], Budget: [/35k/], Content: [/assistant/i], Design: [/apollo clinic/] },
    hasNot: { Features: /blog|payment|login/i, Pages: /blog/i, Project: /apollo/i },
    excluded: [/blog/i, /login/i],
  },
  boutique: {
    has: { Project: [/online shop/i, /Rangoli Threads/], Features: [/upi|online payments/i], Deadline: [/mid october/i], Budget: [/50k/], Design: [/nykaa/], Revisions: [/3 revisions/], 'Other details': [/60 products/] },
    hasNot: { Features: /wishlist|cash|cod\b/i, Project: /nykaa/i },
    excluded: [/wishlist/, /cod|cash/i],
    before: { ask: [/Do you want the wishlist in the first version\?/], deadline: /mid october/i },
  },
  homestay: {
    has: { Project: [/Misty Hills/], Pages: [/home, rooms, gallery,? (and )?contact/i], Features: [/booking form/i], Deadline: [/January 26/], Budget: [/20( savira|,000)/], Design: [/airbnb/], Approval: [/approve/], Revisions: [/2 sala/] },
    hasNot: { Features: /map/i, Project: /airbnb/i },
    excluded: [/map/],
  },
  hindi: {
    aiOnly: true,
    has: { Project: [/bakery/i], Pages: [/home, menu,? and contact/i], Features: [/menu/i], Deadline: [/10 March/], Budget: [/20,000/], Approval: [/approval/] },
    hasNot: { Features: /gallery|login/i },
    excluded: [/login/i, /gallery/i],
  },
  kannada: {
    aiOnly: true,
    has: { Project: [/hotel/i], Pages: [/4 pages/], Features: [/menu/i], Deadline: [/February 5/], Budget: [/25,000/], Design: [/red and gold/] },
    hasNot: { Features: /booking|payment/i },
    excluded: [/payment/i, /booking/i],
  },
  furniture: {
    has: { Project: [/furniture showroom/, /Woodcraft/], Pages: [/4 pages/], Deadline: [/8 March|8th/], Budget: [/35k/], Design: [/urban ladder/i], Approval: [/Dad/] },
    hasNot: { Features: /enquiry|3d/i, Project: /; |urban/i },
    excluded: [/3d viewer/i, /enquiry form/],
    before: { ask: [/Do you want the 3d room viewer in the first version\?/] },
  },
  yogi: {
    has: { Pages: [/1 page|single page/i], Features: [/regist/i], Deadline: [/1st june/i], Budget: [/12k/], Design: [/green/i], Revisions: [/2/] },
    hasNot: { Features: /fee|login|accounts/i },
    excluded: [/blog/, /fee payment/],
  },
  travel: {
    has: { Project: [/Hill Trails/], Pages: [/home, packages, reviews,? (and )?contact/i], Features: [/customer reviews/i], Deadline: [/month/], Budget: [/60( thousand|,000)/], Design: [/thrillophilia/], Approval: [/co founder/], Revisions: [/2|two/] },
    hasNot: { Features: /calendar|login/i, Project: /thrillophilia/i },
    excluded: [/calendar/, /login/],
  },
  turf: {
    has: { Pages: [/home, slots, rules,? (and )?contact us/i], Features: [/reserve the ground/], Deadline: [/25th/], Budget: [/45k/], Design: [/neon green/i, /playo/i], Approval: [/Suresh/] },
    hasNot: { Features: /tournament|gpay/i, Project: /playo/i },
    excluded: [/tournament/, /advance payment/],
    before: { ask: [/Do you want the tournament page in the first version\?/], deadline: /25th/ },
  },
  tailor: {
    has: { Project: [/website/i], Pages: [/home, kaam,? (and )?contact/i], Deadline: [/20 october/], Budget: [/10-12 hazar/], Content: [/photos/i] },
    hasNot: { Features: /whatsapp|login/i },
    excluded: [/login/, /whatsapp button/i],
  },
  library: {
    has: { Project: [/site/i], Pages: [/home, search, new arrivals,? (and )?contact/i], Features: [/search books/], Deadline: [/28 march/i], Budget: [/9,000/], Content: [/secretary/i], Approval: [/Treasurer/], Revisions: [/1 round|one round/i] },
    hasNot: { Features: /reserv|booking/i },
    excluded: [/reserving/],
    before: { ask: [/Do you want booking in the first version\?/] },
  },
};

describe.each(all.map((p) => [p.name, p] as const))('%s', (name, pair) => {
  const want = EXPECTED[name];
  describe.each(want.aiOnly ? [true] : [false, true])('with AI: %s', (ai) => {
    const { before, after } = run(pair, ai);

    it('gets the right brief after the reply', () => {
      for (const [label, res] of Object.entries(want.has)) for (const re of res) expect(after.field(label), label).toMatch(re);
      for (const [label, re] of Object.entries(want.hasNot ?? {})) expect(after.field(label), label).not.toMatch(re);
      for (const re of want.excluded) expect(after.out).toMatch(re);
      if (want.ask) expect(after.questions.some((q) => want.ask!.test(q)), after.questions.join('\n')).toBe(true);
    });

    it('asks about the open items, not the generic list', () => {
      for (const re of want.before?.ask ?? []) expect(before.questions.some((q) => re.test(q)), before.questions.join('\n')).toBe(true);
      if (want.before?.ask) expect(before.questions.join('\n')).not.toMatch(GENERIC);
      if (want.before?.deadline) expect(before.field('Deadline')).toMatch(want.before.deadline);
      expect(after.questions.join('\n')).not.toMatch(GENERIC);
    });

    it('never files a reference site under Project, and never quotes words the client did not write', () => {
      for (const { points } of [before, after]) {
        for (const p of points) {
          if (p.decision === 1) expect(p.quote).not.toMatch(/tokai|haldiram|petsworld|apollo|nykaa|airbnb|urban ladder|thrillophilia|playo/i);
          if (p.source === 'rule' && p.quote) expect(pair.request + '\n' + pair.reply).toContain(p.quote);
        }
      }
    });
  });
});
