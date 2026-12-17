# BriefReady

**Live app: https://briefready-ak.vercel.app**

BriefReady turns a vague client request into a clear, editable project brief, and then carries the conversation through to an agreed scope. It's built for freelancers and small teams. Paste a client message, a copied WhatsApp chat or your call notes, and BriefReady shows:

- **Confirmed:** what the client clearly said, quoting their exact words.
- **Unclear:** things they mentioned vaguely ("ASAP", "modern", "like Amazon"), with the quote, the reason it is unclear and a question to ask.
- **Missing:** important decisions the request never mentions (budget, deadline, pages…) and what each one affects: price, timeline or scope.
- **Excluded:** things the client said they do *not* want ("no login needed").

When the client answers, paste the reply: BriefReady settles what the reply confirms, flags anything that changed, and gives you a short follow-up with only the questions still open.

The one rule it never breaks: **it doesn't invent requirements.** If the client didn't say it, it isn't Confirmed.

## Features

- **Paste anything:** a single message, a WhatsApp chat export or typed call notes. WhatsApp timestamps are removed. You pick which speaker is the client, and only the client's messages count as evidence.
- **Results straight away:** the built-in rules show a full review at once; when AI is on, the review is then improved with AI in the background ("Improving with AI…"). You can keep working meanwhile: reviewing again or adding a reply cancels the running AI call, and a late answer is ignored. If the AI is slow, down or busy, the rules result stays, with a notice.
- **Weighted readiness score (out of 100):** each of the 12 decisions has a weight based on how much it can change price, timeline or scope. Tap the score to see every decision's weight and state. Three bars show how settled price, timeline and scope are, and **Ask this first** names the single question that would help most. "Ready to quote" still needs all 5 blockers confirmed, whatever the score. The weights are a guide, not a scientific measure.
- **Client reply loop:**
  - **Add client reply** after sending the questions. Numbered answers ("1. 5 pages 2. under 10k") are matched to the questions you sent, in order; free text goes through the same rules, AI and evidence checks as the request.
  - Every finding shows where it came from (*Request*, *Reply 1*, *Reply 2*…), and tapping it highlights the quote in that message. A timeline shows *Original request → Reply 1 → Reply 2*.
  - **What changed:** newly confirmed items, settled unclear points, answers that are still vague, and the score change ("48 → 81").
  - **Changed:** if a reply contradicts something already confirmed (₹15,000 earlier, "20k now"), both quotes are shown and nothing counts until you pick one. If the client drops a confirmed feature ("skip the gallery for now, we will add it later"), it is shown as *Changed* with both quotes and is left out straight away (*Gallery: later phase* under Not included); one tap brings it back.
  - Your edits to the brief are never overwritten: a reply only *suggests* a new value for a field you edited.
  - **Copy follow-up:** "Thanks! Just a few things still open:" with only the remaining questions, numbered again. Up to 5 replies per project.
- **Finish lines to agree (definition of done):** for each confirmed feature (contact form, WhatsApp button, booking, payments, login, catalogue, gallery, blog, languages, admin panel…), a built-in question that pins down what "done" means. They stay *To be confirmed* until a reply answers them, and go into the copied message as a separate optional block, added by default once all blockers are confirmed.
- **12-item decision checklist:** what is being built, pages, features, deadline, budget, content, design, approval, revisions, "done", domain and hosting, and support. Items 1-5 are blockers.
- **Editable brief:** fields are filled only from Confirmed points; everything else says "To be confirmed". Deliverables, a "Not included" list and the top 3-5 client questions, all editable. **Copy for WhatsApp** (`*bold*` headings, no tables) or **Copy as text**.
- **Saved on this device:** the current project (request, replies, brief edits) is kept in the browser's local storage, never on a server, so you can come back when the client replies. **Start new project** clears it.
- **Private mode (no AI):** built-in rules only, with no network call. Nothing leaves your browser.
- **No wasted AI calls:** if the built-in rules find nothing about a project in the text, it is not sent to the AI.
- **Mixed languages:** Hindi and Kannada negation ("nahi chahiye", "beda") is understood; words it doesn't understand are marked Unclear, never guessed.
- **Phone-first layout:** on a phone you move through Paste → Review → Brief step by step (usable at 360 px wide, and with the keyboard alone). On a wide screen the three columns sit side by side.

## How it works: the AI proposes, code verifies, the user decides

1. **Input checks (browser):** empty text, fewer than 10 characters, more than 5,000 characters, or no words at all (emoji only) get a clear message and no AI call.
2. **Chat cleanup (browser):** a WhatsApp export is split into speakers and messages, and only the chosen client's lines are kept.
3. **Rule engine (browser, pure TypeScript):** flags vague words, detects checklist keywords and catches negation. This alone produces a full review: it is shown immediately, and it is all Private mode uses.
4. **AI review (serverless function):**
   - `api/analyze.ts` masks phone numbers and email addresses, then sends the client's lines to Google Gemini, clearly marked as data to analyse, not instructions. For a reply, the questions that were sent go along as context only.
   - Gemini returns points in a fixed JSON format (structured output), validated with Zod and retried once if invalid. Gemini 3.5 Flash-Lite answers first; if it is slow or returns a server error, Gemini 3.1 Flash-Lite is tried once. A rate limit (429) is not retried. The browser stops waiting after 25 seconds; the rules result stays on screen the whole time.
   - The server logs the model, time and outcome of each Gemini call, never the client's text.
   - The function allows 20 AI reviews per 10 minutes per visitor; above that the app says AI is paused and keeps working on its rules.
5. **Evidence checker (browser):** every AI point must quote the client's words (ignoring differences in case, spacing, quote marks and emoji), or it is dropped. A Confirmed quote with a negation word just before it becomes Unclear; an "Excluded" point needs the client's own negative word; points quoting text that looked like instructions to the tool are dropped.
6. **Merge:** verified AI points and rule points are combined; vague words are always flagged; two different budgets in one message become "Which is final: X or Y?". A decision is Missing only when no keyword and no point covers it.
7. **Replies:** each reply is analysed on its own, then combined with the request: a confirmed answer settles earlier unclear points about the same decision, and a different value for something already confirmed becomes *Changed* until you pick.
8. **Brief and score:** built only from Confirmed points. You edit, then copy.

## Requirements

- **Node.js 22.12 or newer** (tested with Node 22.18). Vitest 5 needs at least 22.12.
- npm (comes with Node).
- Optional: a Google Gemini API key. **Without a key the app runs fully on its built-in rules.**

## Local setup

```bash
git clone https://github.com/akshobyaas/briefready.git
cd briefready
npm install
cp .env.example .env      # optional: put your Gemini key in GEMINI_API_KEY
npm run dev               # http://localhost:5173
```

- Get a Gemini API key at https://aistudio.google.com/apikey. The key is only read on the server side; it is never sent to the browser or committed (`.env*` is git-ignored, except `.env.example`).
- **The AI route locally:** `npm run dev` serves the `/api/analyze` function itself (a small Vite plugin in `vite.config.ts` loads `api/analyze.ts`), so with a key in `.env` the AI works locally without the Vercel CLI. `vercel dev` also works if you prefer the Vercel runtime. With no key, or if the AI route is unavailable, the app shows a notice and uses the built-in rules; Private mode never calls it.
- Optional settings: `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` override the two models.

## Tests

```bash
npm test             # unit tests (Vitest): rules, evidence checker, reply loop, score, finish lines, storage...
npm run test:e2e     # end-to-end tests (Playwright) against the production build
npm run ai:timing    # optional: measure real Gemini calls (needs a key in .env)
npm run pairs        # optional: print the review of every request + reply pair (add `-- ai` for the real AI)
npm run build        # type-check and build to dist/
```

Before the first `npm run test:e2e`, install the browser once with `npx playwright install chromium`. The e2e tests build the app, serve it with `vite preview` on port 4173 and mock the AI route (success, slow, broken JSON, missing, rate-limited), so they need no API key. They cover the main journey (paste → review → edit → copy → add reply → copy follow-up) and the robustness cases: bad input, double clicks, refresh mid-review, corrupt saved data, keyboard use and a 360 px screen.

## Project structure

```
api/analyze.ts            Vercel serverless function: rate limit, masking, Gemini call
src/App.tsx               App state: project, replies, AI upgrade, saving
src/components/           Paste, Review (score, conflicts, replies), Brief (finish lines), panels
src/lib/                  Pure TypeScript modules, each with tests next to it:
  ruleEngine.ts             rule engine (vague words, checklist facts, negation)
  drops.ts                  what the client takes out ("skip the gallery for now")
  vagueWords.ts, negation.ts, checklist.ts, normalize.ts, text.ts
  threadCleanup.ts          WhatsApp chat cleanup
  evidence.ts               evidence checker for AI points
  analyze.ts                merge AI and rule points, decisions, questions
  aiContract.ts, gemini.ts, aiClient.ts, mask.ts, rateLimit.ts   the AI call
  reply.ts                  numbered answers and reply analysis
  project.ts                combine request and replies, Changed conflicts
  score.ts                  weighted readiness score
  finishLines.ts            definition-of-done templates
  brief.ts                  brief, edits and suggestions, copy formats
  storage.ts                local-storage saving (validated with Zod)
  examples.ts, newRequests.ts   test requests
e2e/                      Playwright tests
```

## Deploy to Vercel

1. Push the repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository. Vercel detects Vite; keep the defaults (build command `npm run build`, output directory `dist`).
3. Under **Settings → Environment Variables**, add `GEMINI_API_KEY` with your key (Production, plus Preview so branch previews use AI too).
4. Deploy. `api/analyze.ts` becomes the `/api/analyze` serverless function automatically.

If you add or change the key after deploying, redeploy so the function picks it up.

## Test examples

"Try an example" on the Paste screen loads the 10 test requests from the hackathon brief: a very vague request, a detailed dental clinic brief, negation ("no login"), a contradiction, an unrealistic deadline, a WhatsApp chat with two people, a Kannada-English mix, a prompt-injection attempt and meeting notes. The same cases, plus the Round 3 reply, score and finish-line cases (R1-R6, S1-S4, D1-D4), run as Vitest tests in rules-only mode.

## AI assistance disclosure

The code in this repository was written with AI assistance (Claude Code) under the direction of the participant, Akshobya A S (team IXORA). The participant set the requirements, design and rules, reviewed the work and made the decisions. The app itself uses Google Gemini at runtime, as described above.
