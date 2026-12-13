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

interface Result {
  analysis: Analysis;
  notices: Notice[];
  clientName: string | null;
  /** The pasted text this result was made from (to spot later edits). */
  input: string;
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
  const [briefEdited, setBriefEdited] = useState(false);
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
    pending.current?.abort();

    let analysis: Analysis;
    const notices: Notice[] = [];
    if (privateMode) {
      // rules only: no network call at all
      analysis = analyzeRulesOnly(evidence);
      notices.push({ text: 'Private mode: results come from the built-in rules only. Nothing left your browser.' });
    } else {
      const controller = new AbortController();
      pending.current = controller;
      setBusy(true);
      try {
        const timer = setTimeout(() => controller.abort(), AI_WAIT_MS);
        const ai = await fetchAiPoints(evidence, controller.signal).finally(() => clearTimeout(timer));
        if (pending.current !== controller) return; // a newer review started
        if (ai.ok) {
          const out = analyzeWithAi(evidence, ai.points);
          analysis = out.analysis;
          notices.push({ text: "Reviewed with AI. Every AI point was checked against the client's exact words, and the built-in rules were added." });
          if (out.dropped.length) {
            const n = out.dropped.length;
            notices.push({ text: `${n} AI finding${n === 1 ? ' was' : 's were'} removed because ${n === 1 ? 'it' : 'they'} did not pass the evidence check (quote not in the client's words, or about something not decided yet).` });
          }
        } else {
          analysis = analyzeRulesOnly(evidence);
          notices.push({ text: `AI review is unavailable (${ai.error}), so these results come from the built-in rules only.`, warn: true });
        }
      } catch {
        if (pending.current !== controller) return;
        analysis = analyzeRulesOnly(evidence);
        notices.push({
          text: `AI review took longer than ${AI_WAIT_MS / 1000} seconds, so these results come from the built-in rules only.`,
          warn: true,
        });
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setBusy(false);
        }
      }
    }
    if (analysis.ignored.length)
      notices.push({ text: 'Some text looked like instructions to this tool, not part of the request. It was ignored.' });
    setResult({ analysis, notices, clientName: thread ? client : null, input: text });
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
