import { useMemo, useRef, useState } from 'react';
import BriefScreen from './components/BriefScreen';
import PasteScreen from './components/PasteScreen';
import ReviewScreen from './components/ReviewScreen';
import { AI_WAIT_MS, fetchAiPoints } from './lib/aiClient';
import { analyzeRulesOnly, analyzeWithAi } from './lib/analyze';
import { buildBrief, type Brief } from './lib/brief';
import { checkInput } from './lib/inputCheck';
import { clientLines, guessClient, looksLikeThread, parseThread } from './lib/threadCleanup';
import type { Analysis } from './lib/types';
import type { Notice } from './components/ReviewScreen';

type Screen = 'paste' | 'review' | 'brief';

/** Shown whenever the AI review fails or times out. No technical details. */
const AI_UNAVAILABLE = 'AI review is unavailable right now, so these results come from the built-in rules.';

interface Result {
  analysis: Analysis;
  notices: Notice[];
  clientName: string | null;
  /** The pasted text this result was made from (to spot later edits). */
  input: string;
  /** The client's words that were reviewed (only the client's lines for a chat). */
  evidence: string;
}

const STEPS: { id: Screen; label: string }[] = [
  { id: 'paste', label: '1 Paste' },
  { id: 'review', label: '2 Review' },
  { id: 'brief', label: '3 Brief' },
];

export default function App() {
  const [text, setText] = useState('');
  const [privateMode, setPrivateMode] = useState(false);
  const [chosenClient, setChosenClient] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);
  /** True once the user has changed anything in the brief (re-reviewing would lose it). */
  const [briefEdited, setBriefEditedState] = useState(false);
  /** Latest value of briefEdited, readable after an await (edits can happen while the AI review runs). */
  const briefEditedRef = useRef(false);
  const setBriefEdited = (v: boolean) => {
    briefEditedRef.current = v;
    setBriefEditedState(v);
  };
  const LOSE_EDITS = 'The brief was edited while the AI review was running. Replace it with the new review? Your edits to the brief will be lost.';
  const [screen, setScreen] = useState<Screen>('paste');
  const [activeIds, setActiveIds] = useState<string[]>([]);
  /** True while the AI review is running. */
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const thread = useMemo(() => (looksLikeThread(text) ? parseThread(text) : null), [text]);
  const client = thread ? (chosenClient && thread.speakers.includes(chosenClient) ? chosenClient : guessClient(thread)) : null;
  const stale = result !== null && result.input !== text;

  const go = (s: Screen) => {
    setScreen(s);
    window.scrollTo({ top: 0 });
  };

  /**
   * The AI step on its own: AI points, checked against the client's words and merged with the rules.
   * If the AI is unavailable, the rules' results with a notice that offers to try again. Null when a
   * newer review started meanwhile.
   */
  const aiReview = async (evidence: string): Promise<{ analysis: Analysis; notices: Notice[] } | null> => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const unavailable = () => ({ analysis: analyzeRulesOnly(evidence), notices: [{ text: AI_UNAVAILABLE, warn: true, retry: true }] });
    try {
      const timer = setTimeout(() => controller.abort(), AI_WAIT_MS);
      const ai = await fetchAiPoints(evidence, controller.signal).finally(() => clearTimeout(timer));
      if (pending.current !== controller) return null;
      if (!ai.ok) return unavailable();
      const { analysis, dropped } = analyzeWithAi(evidence, ai.points);
      const notices: Notice[] = [
        { text: "Reviewed with AI. Every AI point was checked against the client's exact words, and the built-in rules were added." },
      ];
      if (dropped.length) {
        const n = dropped.length;
        notices.push({ text: `${n} AI finding${n === 1 ? ' was' : 's were'} removed because ${n === 1 ? 'it' : 'they'} did not pass the evidence check (quote not in the client's words, about something not decided yet, or filed under a decision it does not mention).` });
      }
      return { analysis, notices };
    } catch {
      if (pending.current !== controller) return null;
      return unavailable();
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  const withIgnoredNotice = (analysis: Analysis, notices: Notice[]) =>
    analysis.ignored.length
      ? [...notices, { text: 'Some text looked like instructions to this tool, not part of the request. It was ignored.' }]
      : notices;

  /** "Try AI review again": re-runs only the AI step on the same client words. */
  const retryAi = async () => {
    // Private mode: nothing may leave the browser, so no AI call at all
    if (!result || busy || privateMode) return;
    if (briefEdited && !window.confirm('Try the AI review again? The brief will be rebuilt from the new review, and your edits to the brief will be lost.')) return;
    const editedBefore = briefEditedRef.current;
    const out = await aiReview(result.evidence);
    if (!out) return;
    // edits made while waiting are not replaced without asking
    if (!editedBefore && briefEditedRef.current && !window.confirm(LOSE_EDITS)) return;
    setResult({ ...result, analysis: out.analysis, notices: withIgnoredNotice(out.analysis, out.notices) });
    setBrief(buildBrief(out.analysis));
    setBriefEdited(false);
    setActiveIds([]);
  };

  const review = async () => {
    const problem = checkInput(text);
    if (problem) {
      setError(problem);
      return;
    }
    const evidence = thread && client ? clientLines(thread, client) : text.trim();
    if (!evidence.trim()) {
      setError(`${client ?? 'The client'} has no messages in this chat. Pick who the client is.`);
      return;
    }
    if (
      result &&
      briefEdited &&
      !window.confirm('Review this request again? The brief will be rebuilt from the new review, and your edits to the brief will be lost.')
    ) {
      return;
    }
    setError(null);
    // cancel a review still running; its result is then ignored
    pending.current?.abort();
    pending.current = null;
    setBusy(false);

    let out: { analysis: Analysis; notices: Notice[] } | null;
    if (privateMode) {
      // rules only: no network call at all
      out = { analysis: analyzeRulesOnly(evidence), notices: [{ text: 'Private mode: results come from the built-in rules only. Nothing left your browser.' }] };
    } else {
      const editedBefore = briefEditedRef.current;
      out = await aiReview(evidence);
      if (!out) return; // a newer review started
      if (!editedBefore && briefEditedRef.current && !window.confirm(LOSE_EDITS)) return;
    }
    const { analysis } = out;
    const notices = withIgnoredNotice(analysis, out.notices);
    setResult({ analysis, notices, clientName: thread ? client : null, input: text, evidence });
    setBrief(buildBrief(analysis));
    setBriefEdited(false);
    setActiveIds([]);
    go('review');
  };

  const staleNote = stale ? (
    <p className="notice notice-warn">
      The request was edited. Press <strong>Review request</strong> to update the review and brief
      {briefEdited ? ' (you will be asked first, because your brief edits will be replaced)' : ''}.
    </p>
  ) : null;

  return (
    <div className="app">
      <header className="app-header">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go('paste');
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            ✓
          </span>
          BriefReady
        </a>
        {privateMode && <span className="badge">Private mode</span>}
      </header>

      {result && (
        <nav className="steps" aria-label="Steps">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`step${screen === s.id ? ' step-on' : ''}`}
              aria-current={screen === s.id ? 'step' : undefined}
              onClick={() => go(s.id)}
            >
              {s.label}
            </button>
          ))}
        </nav>
      )}

      <main className={`app-main workspace show-${screen}${result ? ' has-result' : ''}`}>
        <div className="col col-paste">
          <PasteScreen
            text={text}
            onTextChange={(t) => {
              setText(t);
              if (error) setError(null);
            }}
            privateMode={privateMode}
            onPrivateModeChange={setPrivateMode}
            thread={thread}
            client={client}
            onClientChange={setChosenClient}
            error={error}
            busy={busy}
            onReview={review}
          />
        </div>
        {result && brief && (
          <>
            <div className="col col-review">
              {staleNote}
              <ReviewScreen
                analysis={result.analysis}
                notices={result.notices}
                clientName={result.clientName}
                activeIds={activeIds}
                onActivate={setActiveIds}
                onOpenBrief={() => go('brief')}
                onRetryAi={privateMode ? undefined : retryAi}
                busy={busy}
              />
            </div>
            <div className="col col-brief">
              {staleNote}
              <BriefScreen
                brief={brief}
                onChange={(b) => {
                  setBrief(b);
                  setBriefEdited(true);
                }}
                analysis={result.analysis}
                clientName={result.clientName}
                activeIds={activeIds}
                onActivate={setActiveIds}
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
