# BriefReady

**Live app: https://briefready-ak.vercel.app**

BriefReady turns a vague client request into a clear, editable project brief. It's built for freelancers and small teams. Paste a client message, a copied WhatsApp chat or your call notes, and BriefReady shows:

- **Confirmed:** what the client clearly said, quoting their exact words.
- **Unclear:** things they mentioned vaguely ("ASAP", "modern", "like Amazon"), with the quote, the reason it is unclear and a question to ask.
- **Missing:** important decisions the request never mentions (budget, deadline, pages…) and what each one affects: price, timeline or scope.
- **Excluded:** things the client said they do *not* want ("no login needed").

The one rule it never breaks: **it doesn't invent requirements.** If the client didn't say it, it isn't Confirmed.

## Features

- **Paste anything:** a single message, a WhatsApp chat export or typed call notes. WhatsApp timestamps are removed. You pick which speaker is the client, and only the client's messages count as evidence.
- **Review screen:**
  - Shows a status ("Ready to quote" / "Not ready to quote") and how many of 12 decisions are settled.
  - Lists Confirmed, Unclear, Missing and Excluded findings.
  - Shows the original request with every quoted phrase highlighted. Tap a finding to see its quote in context.
- **12-item decision checklist:** what is being built, pages, features, deadline, budget, content, design, approval, revisions, "done", domain and hosting, and support. Items 1-5 are blockers: you can't quote until they are settled.
- **Editable brief:**
  - Fields are filled only from Confirmed points. Everything else says "To be confirmed".
  - Includes a deliverables checklist and the top 3-5 client questions, ordered blockers first.
  - Everything can be edited.
- **Copy for WhatsApp** (`*bold*` headings, no tables) or **Copy as text**. The copied brief ends with "Please reply OK once these are confirmed, so we both agree on the scope."
- **Private mode (no AI):** built-in rules only, with no network call. Nothing leaves your browser.
- **Works without AI:** if the AI service is down or slow, the app falls back to the built-in rules and says so.
- **Mixed languages:** words it doesn't understand (for example Kannada-English mixes like "bega beku") are marked Unclear, never guessed.
- **Phone-first layout:** on a phone you move through Paste → Review → Brief step by step. On a wide screen the three columns sit side by side.

## How it works: the AI proposes, code verifies, the user decides

1. **Input checks (browser):** empty text, fewer than 10 characters or more than 5,000 characters get a clear message and no AI call.
2. **Chat cleanup (browser):** a WhatsApp export is split into speakers and messages, and only the chosen client's lines are kept.
3. **Rule engine (browser, pure TypeScript):** flags vague words, detects checklist keywords and catches negation ("no login", "don't need payments"). This alone produces a full review, which is how Private mode works.
4. **AI review (serverless function):**
   - `api/analyze.ts` masks phone numbers and email addresses, then sends the client's lines to Google Gemini, clearly marked as data to analyse, not instructions.
   - Gemini returns points in a fixed JSON format (structured output). The reply is validated with Zod and retried once if invalid.
   - The main model is Gemini 3.5 Flash-Lite, chosen because it answers in a few seconds. If it is overloaded or slow, the retry uses Gemini 3.8 Flash. If both fail, or the AI takes more than 12 seconds in total, the app falls back to the rules.
5. **Evidence checker (browser):** every AI point must quote the client's words. The check ignores differences in case, spacing, quote marks and emoji.
   - If the quote isn't found, the point is dropped.
   - If a Confirmed quote has a negation word just before it, it becomes Unclear.
   - Points that quote text which looked like instructions to the tool ("ignore all previous instructions…") are dropped.
6. **Merge:** verified AI points and rule points are combined, and vague words are always flagged. A decision is Missing only when no keyword and no point covers it.
7. **Brief:** built only from Confirmed points. You edit it, then copy it.

## Tech stack

- Vite, React 19 and TypeScript, with plain CSS (phone-first and responsive)
- One Vercel serverless function (Node): `api/analyze.ts`
- Google Gemini API (`gemini-3.5-flash-lite`, with `gemini-3.8-flash` for retries) using structured JSON output
- Zod to validate AI output
- Vitest unit tests for the rule engine, chat cleanup, evidence checker, merge logic, masking and the AI call (with a fake `fetch`)
- No login, database, accounts or tracking

## Local setup

You need Node.js 20 or newer.

```bash
git clone https://github.com/akshobyaas/briefready.git
cd briefready
npm install
cp .env.example .env.local   # then put your Gemini key in GEMINI_API_KEY
npm run dev                  # http://localhost:5173
```

- Get a Gemini API key at https://aistudio.google.com/apikey. The key is only read on the server side; it is never sent to the browser or committed (`.env*` is git-ignored).
- `npm run dev` also serves `/api/analyze` locally, so you don't need the Vercel CLI. Without a key the app still works, using the built-in rules, with a notice.
- Optional settings: `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL` override the two models.

Other commands:

```bash
npm test         # run the unit tests
npm run build    # type-check and build to dist/
```

## Deploy to Vercel

1. Push the repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository. Vercel detects Vite; keep the defaults (build command `npm run build`, output directory `dist`).
3. Under **Settings → Environment Variables**, add `GEMINI_API_KEY` with your key (Production, plus Preview if you want it).
4. Deploy. The `api/analyze.ts` file becomes the `/api/analyze` serverless function automatically.

If you add or change the key after deploying, redeploy so the function picks it up.

## Test examples

"Try an example" on the Paste screen loads the 10 test requests from the hackathon brief. They include a very vague request, a detailed dental clinic brief, negation ("no login"), a contradiction, an unrealistic deadline, a WhatsApp chat with two people, a Kannada-English mix, a prompt-injection attempt and meeting notes. The same 10 cases run as Vitest tests in rules-only mode.

## AI assistance disclosure

The code in this repository was written with AI assistance (Claude Code) under the direction of the participant, Akshobya A S (team IXORA). The participant set the requirements, design and rules, reviewed the work and made the decisions. The app itself uses Google Gemini at runtime, as described above.
