# BriefReady vs a single-prompt baseline

Run on 18 Dec 2026. 20 client requests, one run per system, same Gemini model.

- **BriefReady**: the app's own pipeline with AI. A WhatsApp thread is cut to the guessed client's lines, the AI is called through the same server code as `/api/analyze` (fixed prompt, JSON schema, Zod), then the evidence check, the rules and the brief run as they do in the browser. Main model `gemini-3.5-flash-lite`, which the app swaps for `gemini-3.1-flash-lite` when it is slow or overloaded (that happened on 3 of 20 requests).
- **Baseline**: one call to `gemini-3.5-flash-lite` (all 20 runs), with the same thinking setting as the app and the prompt *"Turn this client request into a project brief with requirements, missing information and questions"* followed by the client's text. No system prompt, no rules, no evidence check ([baseline.ts](baseline.ts)).

**The labels were written by an AI assistant (Claude) and spot-checked by me.** The scorer and its fixes were also written by the AI assistant.

## Summary

| Measure (totals over 20 requests) | BriefReady | Baseline |
|---|---|---|
| Invented requirements (claims the client never made) | **0** | 10 |
| Negation errors (an excluded item shown as wanted) | 0 | 0 |
| Missed key decisions (the 5 blockers) | **4 of 83** | 13 of 83 |
| Quotes that don't match the client's text | 0 of 158 | 1 of 9 |
| Questions asked | 94 (at most 5 per request) | 165 |
| ...about things the client already answered | 5 | **2** |
| Time per request: median / mean / slowest | **3.5 s** / 3.8 s / 13.3 s | 4.3 s / 5.1 s / **8.6 s** |
| Runs where the AI call failed | 0 | 0 |

How each measure is counted ([score.mjs](score.mjs)):

- **Invented**: the labels list, for each request, tempting things the client never asked for (login, cart, payments, blog, app, admin panel, SEO, an About page, the shop a third person asked for, and so on). A claim counts when a requirement line matches one and is not marked optional, suggested or "not needed". Each item counts once per request. A responsive layout is never counted. This only catches the listed items, so it is a floor, not a full count.
- **Negation errors**: a requirement line mentioning something the client excluded, with no "no/not/without/offline/cash..." on the line.
- **Missed blockers**: decisions 1-5 that the client clearly settled (the value must show up as settled) or never mentioned (it must be flagged as open). Decisions the client left vague or half-stated count as neither. That leaves 83 of 100 to score.
- **Quotes**: BriefReady quotes every point, and all of them are checked. The baseline rarely quotes, so only quoted strings of 3 or more words that it presents as the client's words are counted. Button labels and example searches it put in quote marks are not ([overrides.json](overrides.json)).
- **Questions**: BriefReady's are the brief's questions. For the baseline, every line with a "?" counts, so a question it lists under both "missing information" and "questions" counts twice. A question counts as already answered when it only asks about decisions the client settled, or about something the client excluded.
- **Time**: wall clock from the request to the finished brief.

Raw outputs: [out/runs.json](out/runs.json). Every flag, with the line that caused it: [out/details.md](out/details.md). Scores: [out/scores.json](out/scores.json).

## Three examples where they differ

**1. Vague request, invented spec (r13, cloud kitchen).** *"Need a professional premium website like Zomato for our cloud kitchen, basically everything, menu, offers etc. ... ASAP please, price should be reasonable."* The baseline titled it a "Cloud Kitchen E-Commerce Website" and listed as requirements: login by mobile OTP, cart and checkout with cards, UPI, wallets and cash on delivery, real-time order tracking, an admin dashboard and SEO. The client asked for none of these. BriefReady confirmed only "Website for our cloud kitchen", marked "like Zomato", "everything", "etc", "ASAP" and "reasonable" as Unclear, and asked: *"'like Zomato' can mean a lot. Which parts do you actually need: product listing, search, cart, online payments, customer accounts, delivery tracking?"*

**2. Someone else in the chat (r09, CrossFit box, WhatsApp thread).** The client, Arjun, asked for a schedule, trainer profiles and a trial signup. Then Meera wrote *"also put a shop for protein and merch na"*. The baseline made "E-Commerce / Merchandise Shop: Storefront to sell protein and gym merch" requirement 5 and spent two of its questions on how that shop should work without online payments. BriefReady read only Arjun's lines (it picked the client itself), so the shop never appears and Arjun's "no online payments" stays Excluded.

**3. Pages decided for the client (r19, wedding photographer, Kanglish; the same in 12 of 20 requests).** No page count was given. The baseline wrote its own sitemap ("Key Pages & Sections: Home/Landing Page ... Contact Page") and never asked. BriefReady left Pages as "To be confirmed" and asked *"Roughly how many pages: 1 (single page), 3-5, or more than 5? Which ones?"*. Pages is the main price driver, and that one difference accounts for 12 of the baseline's 13 missed blockers. The 13th is the wedding one-pager (r18): it never mentions a budget at all.

## Where BriefReady still loses

- **It asked more already-answered questions: 5 against 2.** All five come from misreading the client:
  - *Typos* (r08): "need by end of febuary" became an Unclear deadline, and "my partner rahul will aprove final desgin" was not taken as approval. The AI did report the approver, but the app only accepts an approval point that contains an approval keyword, and "aprove" doesn't match. So the client gets asked for the date and the approver they already gave.
  - *False contradictions* (r05, r16): "Payment only on pickup, so no online payment please" and "No payments inside the app, I take UPI separately" were read as saying both yes and no to online payments, so it asks *"Do you need it in this version?"*.
  - *"landing page"* (r20) was not taken as a one-page site, so it asks how many pages.
- **Wrong decision once:** in r15 "flats ... with photos and location" became "Pages: Photos, Location", so pages counted as settled and were never asked about. In r13 "menu" also became "Pages: Menu".
- **Lost the business in Kanglish** (r07): the brief's project line is just "Website"; "tuition centre" / "Vidya Tutorials" were not picked up.
- **Slowest single run:** 13.3 s against 8.6 s, when the main model was slow and the app retried on the fallback model (r07). It is faster on the median.
- **Negations were not an advantage here.** The baseline handled every "no login", "nahi chahiye", "beda", "no cod" correctly, just like BriefReady (0 against 0).
- **Quotes were not much of an advantage either.** The baseline hardly quotes the client (9 times in 20 briefs), and only 1 of those is wrong: in r17 it put "big international school websites" in quote marks, where the client's note said "big international schools' sites". All 158 quotes BriefReady showed are exact. Its evidence check dropped one AI point whose quote joined three separate sentences with "..." (r01).
- **The baseline's questions are often more useful.** BriefReady asks the checklist's fixed questions, at most 5. The baseline asked things the checklist doesn't cover: where RSVP answers should go (r18), how booking alerts should arrive (r03), and a written comparison of the two budgets in r11. Its briefs are also longer and read more like a proposal (about 3,200 characters each).
- **Small polish issues:** in r09 the Features line repeats itself ("Trainer profiles feature included; ... Trainer profiles and a free trial signup form").

## Limits of this comparison

- 20 requests and one run each. Gemini's output varies from run to run, so small differences (1 or 2) mean little.
- Labels by an AI assistant, spot-checked by me. The 5 existing requests come from the test fixtures. No "Gokulam home bakery" request existed in the repo or its git history, so r05 was written new for this eval.
- Scoring is by regex, so it is mechanical and repeatable but only as good as the patterns. It is conservative on inventions: for example, the baseline's r08 "CMS: Ability for the client to easily upload new project photos in the future" was not counted, because "future" reads as optional.
- **The scorer was corrected after the first run.** The first pass gave BriefReady / baseline: invented 0 / 12, negation errors 0 / 4, missed blockers 6 / 14, bad quotes 0 / 16, answered questions 5 / 10. Checking every flag by hand showed most of the baseline's flags were scorer mistakes, so these fixes were made (they apply to both systems):
  1. Ranges written with an en dash ("2 – 3 weeks") now match.
  2. The excluded-login pattern matched "Instagram account", and the dental online-booking pattern matched "Call/WhatsApp buttons for appointment booking". Both patterns were narrowed.
  3. Markdown parsing: an "Out of Scope" list written as a bold bullet now covers the lines under it; numbered bold lines and headings count as lines; the model's opening "Here is..." line is skipped; a heading followed by a "No ..." line is not a claim.
  4. A line saying something "needs confirmation" is not a claim, and "if included" counts as conditional. "bypassing" counts as a negation.
  5. BriefReady sometimes puts its features inside the project point, so for project and features the value may now come from any Confirmed point. Pages, deadline and budget must still be settled.
  6. Manual overrides, each with its reason ([overrides.json](overrides.json)): 15 quoted strings that were not the client's words, and 8 baseline questions that mention a settled or excluded item but ask something new.

## Reproduce

```
node eval/run.mjs          # needs GEMINI_API_KEY in .env; writes eval/out/runs.json (--fresh to run again)
node eval/score.mjs        # scores, writes eval/out/scores.json and eval/out/details.md, prints the table
```
