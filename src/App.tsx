import { useEffect, useMemo, useRef, useState } from 'react';
import BriefScreen from './components/BriefScreen';
import PasteScreen from './components/PasteScreen';
import ReplyPanel from './components/ReplyPanel';
import ReviewScreen from './components/ReviewScreen';
import { copyText } from './copy';
import { AI_WAIT_MS, fetchAiPoints, type AiFetchResult } from './lib/aiClient';
import { analyzeRulesOnly, analyzeWithAi } from './lib/analyze';
import type { SavedState } from './lib/storage';
import { buildBrief, formatFollowUp, mergeBrief, NO_EDITS, snapshotQuestions, trackEdits, type Brief } from './lib/brief';
import { checkInput, looksEmpty, NATIVE_NEEDS_AI, NOTHING_FOUND, NOTHING_FOUND_REPLY, worthAiCall } from './lib/inputCheck';
import { combine, toMessage, type Choice, type Message } from './lib/project';
import { finishLines, finishShare, type FinishLine } from './lib/finishLines';
import { LatestCall, repeatGuard } from './lib/latestCall';
import { analyzeReply, MAX_REPLIES } from './lib/reply';
import { computeScore } from './lib/score';
import { clearState, loadState, saveState, type SavedProject } from './lib/storage';
import { clientLines, guessClient, isOnlySelf, looksLikeThread, parseThread } from './lib/threadCleanup';
import type { Notice } from './lib/types';

type Screen = 'paste' | 'review' | 'brief';

/** Shown whenever the AI review fails or times out. No technical details. */
const AI_UNAVAILABLE = 'AI review is unavailable right now, so these results come from the built-in rules.';
const AI_RATE_LIMITED = 'Many AI reviews were run in the last few minutes, so AI is paused for a while. These results come from the built-in rules.';
const AI_PENDING = 'Improving with AI… You can keep working.';
const AI_TIMED_OUT: AiFetchResult = { ok: false, error: 'timed out' };
const AI_DONE = "Improved with AI. Every AI point was checked against the client's exact words, and the built-in rules were added.";
const AI_INTERRUPTED = 'The AI review was interrupted (the page was reloaded), so these results come from the built-in rules.';
const AI_STOPPED = 'The AI review of the earlier message was stopped when you added this reply, so that message uses the built-in rules.';
const IGNORED = 'Some text looked like instructions to this tool, not part of the request. It was ignored.';

const STEPS: { id: Screen; label: string }[] = [
  { id: 'paste', label: '1 Paste' },
  { id: 'review', label: '2 Review' },
  { id: 'brief', label: '3 Brief' },
];

/** A new project from the review of the original request. */
function startProject(m0: Message): SavedProject {
  const brief = buildBrief(combine([m0]).analysis);
  return { messages: [m0], choices: {}, sent: null, brief, autoBrief: brief, edits: NO_EDITS };
}

/** The project after its messages or choices changed: rebuild the brief, keeping the user's edits. */
function rebuilt(p: SavedProject, messages: Message[], choices: Record<string, Choice>): SavedProject {
  const nextAuto = buildBrief(combine(messages, choices).analysis);
  return { ...p, messages, choices, brief: mergeBrief(p.brief, p.autoBrief, nextAuto, p.edits, messages.length === p.messages.length), autoBrief: nextAuto };
}

/** After a reload, an AI review that was still running is gone: say so, and offer to try again. */
function recover(state: SavedState | null): SavedState | null {
  if (!state?.project) return state;
  const messages = state.project.messages.map((m) =>
    m.notices.some((n) => n.pending) ? { ...m, notices: [{ text: AI_INTERRUPTED, warn: true, retry: true }, ...m.notices.filter((n) => !n.pending)] } : m,
  );
  return { ...state, project: { ...state.project, messages } };
}

const hasEdits = (p: SavedProject) => !!(p.edits.title || p.edits.fields.length || p.edits.deliverables || p.edits.notIncluded);

export default function App() {
  const [initial] = useState(() => recover(loadState()));
  const [text, setText] = useState(initial?.input ?? '');
  const [privateMode, setPrivateMode] = useState(initial?.privateMode ?? false);
  const [chosenClient, setChosenClient] = useState<string | null>(initial?.chosenClient ?? null);
  const [project, setProject] = useState<SavedProject | null>(initial?.project ?? null);
  const [screen, setScreen] = useState<Screen>(initial?.project ? 'review' : 'paste');
  const [error, setError] = useState<string | null>(null);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [followToast, setFollowToast] = useState<string | null>(null);
  /** The AI call in flight. It never blocks the user: newer input cancels it. */
  const [aiCall] = useState(() => new LatestCall());
  const [isRepeat] = useState(() => repeatGuard());
  /** Latest project, readable after an await (the brief can be edited while the AI runs). */
  const projectRef = useRef(project);
  projectRef.current = project;

  // save on every change: the request box, the settings and the project
  useEffect(() => {
    saveState({ v: 1, input: text, privateMode, chosenClient, project });
  }, [text, privateMode, chosenClient, project]);

  const thread = useMemo(() => (looksLikeThread(text) ? parseThread(text) : null), [text]);
  const client = thread ? (chosenClient && thread.speakers.includes(chosenClient) ? chosenClient : guessClient(thread)) : null;
  const messagesKey = project?.messages;
  const choicesKey = project?.choices;
  const view = useMemo(() => (messagesKey ? combine(messagesKey, choicesKey) : null), [messagesKey, choicesKey]);
  const stale = project !== null && project.messages[0].input !== text;
  const finish = useMemo(() => (view ? finishLines(view.analysis.points) : []), [view]);
  const score = useMemo(() => (view ? computeScore(view.analysis, finishShare(finish)) : null), [view, finish]);
  // the score before the latest reply, to show the change ("48 → 81")
  const previousScore = useMemo(() => {
    if (!messagesKey || messagesKey.length < 2) return null;
    const before = combine(messagesKey.slice(0, -1), choicesKey);
    return computeScore(before.analysis, finishShare(finishLines(before.analysis.points))).total;
  }, [messagesKey, choicesKey]);
  const includeFinish = project?.includeFinish ?? score?.ready ?? false;

  const go = (s: Screen) => {
    setScreen(s);
    window.scrollTo({ top: 0 });
    // three columns side by side: each scrolls on its own, so show the top of that one (the score after a reply)
    document.querySelector(`.col-${s}`)?.scrollTo({ top: 0 });
  };

  /**
   * Improve message `m` with AI in the background; its rules result is already on screen. When the AI
   * answers, the message is replaced, unless the project moved on meanwhile. The brief keeps the user's
   * edits (an edited field only gets a suggestion). On failure the rules result stays, with a notice.
   */
  const upgrade = async (m: Message) => {
    const context = m.index ? m.sent?.map((q) => q.text) : undefined; // for a reply: the questions it answers
    const ai = await aiCall.run<AiFetchResult>((signal) => fetchAiPoints(m.text, signal, context), AI_WAIT_MS, AI_TIMED_OUT);
    if (!ai) return; // cancelled, or a newer call started
    setProject((cur) => {
      if (!cur || cur.messages.length !== m.index + 1 || cur.messages[m.index] !== m) return cur; // the project moved on
      const kept = m.notices.filter((n) => !n.pending);
      let next: Message;
      if (ai.ok) {
        const out = m.index === 0 ? { ...analyzeWithAi(m.text, ai.points), numbered: undefined } : analyzeReply(m.text, m.sent ?? [], ai.points);
        const notices: Notice[] = [
          { text: m.index === 0 ? AI_DONE : "Reply improved with AI. Every AI point was checked against the reply's exact words." },
          ...kept,
        ];
        if (out.dropped.length) notices.push({ text: droppedText(out.dropped.length) });
        if (looksEmpty(out.analysis)) notices.unshift({ text: m.index === 0 ? NOTHING_FOUND : NOTHING_FOUND_REPLY, warn: true });
        next = toMessage(m.index, m.input, out.analysis, { clientName: m.clientName, notices, sent: m.sent, numbered: m.numbered });
      } else {
        next = { ...m, notices: [{ text: ai.rateLimited ? AI_RATE_LIMITED : AI_UNAVAILABLE, warn: true, retry: true }, ...kept] };
      }
      return rebuilt(cur, [...cur.messages.slice(0, m.index), next], cur.choices);
    });
  };

  /** "Try AI review again": the latest message, read again with AI. */
  const retryAi = () => {
    const p = projectRef.current;
    if (!p || privateMode) return;
    const last = p.messages[p.messages.length - 1];
    if (!last.notices.some((n) => n.retry)) return; // already running (double-click)
    const waiting: Message = { ...last, notices: [{ text: AI_PENDING, pending: true }, ...last.notices.filter((n) => !n.retry)] };
    setProject({ ...p, messages: [...p.messages.slice(0, -1), waiting] });
    void upgrade(waiting);
  };

  const review = () => {
    const problem = checkInput(text);
    if (problem) {
      setError(problem);
      return;
    }
    if (thread && isOnlySelf(thread)) {
      setError('This chat only has your own messages. Paste a chat that includes what the client wrote.');
      return;
    }
    const evidence = thread && client ? clientLines(thread, client) : text.trim();
    if (!evidence.trim()) {
      setError(`${client ?? 'The client'} has no messages in this chat. Pick who the client is.`);
      return;
    }
    const p = projectRef.current;
    if (p && (p.messages.length > 1 || hasEdits(p))) {
      const replies = p.messages.length - 1;
      const lost = [hasEdits(p) ? 'your edits to the brief' : '', replies ? `${replies} client repl${replies === 1 ? 'y' : 'ies'}` : ''].filter(Boolean).join(' and ');
      if (!window.confirm(`Review this request again? This starts over: ${lost} will be removed.`)) return;
    }
    setError(null);
    if (isRepeat(JSON.stringify(['review', evidence, privateMode]))) return;
    // the rules' result straight away; the AI improves it in the background
    const analysis = analyzeRulesOnly(evidence);
    const notices: Notice[] = [];
    const empty = looksEmpty(analysis);
    // nothing about a project in it: not worth an AI call
    const readable = worthAiCall(analysis);
    const useAi = !privateMode && readable;
    if (empty && !useAi) notices.push({ text: readable ? NATIVE_NEEDS_AI : NOTHING_FOUND, warn: true });
    if (privateMode) notices.push({ text: 'Private mode: results come from the built-in rules only. Nothing left your browser, and the project is saved only on this device.' });
    if (useAi) notices.push({ text: AI_PENDING, pending: true });
    if (analysis.ignored.length) notices.push({ text: IGNORED });
    const m0 = toMessage(0, text, analysis, { clientName: thread ? client : null, notices });
    aiCall.cancel();
    setProject(startProject(m0));
    setActiveIds([]);
    setReplyOpen(false);
    go('review');
    if (useAi) void upgrade(m0);
  };

  /** Read a client reply and add it to the project. True when it was added. */
  const addReply = (replyText: string): boolean => {
    const p = projectRef.current;
    if (!p) return false;
    const index = p.messages.length;
    if (index - 1 >= MAX_REPLIES) {
      setReplyError(`A project holds at most ${MAX_REPLIES} replies.`);
      return false;
    }
    const problem = checkInput(replyText, 'reply');
    if (problem) {
      setReplyError(problem);
      return false;
    }
    // a pasted chat: only the client's lines count
    const replyThread = looksLikeThread(replyText) ? parseThread(replyText) : null;
    const replyClient = replyThread ? (p.messages[0].clientName && replyThread.speakers.includes(p.messages[0].clientName) ? p.messages[0].clientName : guessClient(replyThread)) : null;
    const evidence = replyThread && replyClient && !isOnlySelf(replyThread) ? clientLines(replyThread, replyClient) : replyThread ? '' : replyText.trim();
    if (!evidence.trim()) {
      setReplyError('This chat has no messages from the client.');
      return false;
    }
    setReplyError(null);
    if (isRepeat(JSON.stringify(['reply', evidence, privateMode]))) return false;
    const sent = p.sent ?? snapshotQuestions(p.brief, includeFinish ? finish : [], p.autoBrief);
    const ra = analyzeReply(evidence, sent, null);
    const empty = looksEmpty(ra.analysis);
    const readable = worthAiCall(ra.analysis);
    const useAi = !privateMode && readable;
    const notices: Notice[] = [];
    if (empty && !useAi) notices.push({ text: readable ? NATIVE_NEEDS_AI : NOTHING_FOUND_REPLY, warn: true });
    if (privateMode) notices.push({ text: 'Private mode: this reply was read with the built-in rules only. Nothing left your browser.' });
    if (useAi) notices.push({ text: AI_PENDING, pending: true });
    if (ra.numbered) notices.push({ text: `Numbered answers were matched to the ${sent.length} question${sent.length === 1 ? '' : 's'} you sent, in order.` });
    if (ra.analysis.ignored.length) notices.push({ text: 'Some text in the reply looked like instructions to this tool. It was ignored.' });
    // an AI call still running for an earlier message is cancelled: that message keeps its rules result
    aiCall.cancel();
    const stopped = p.messages.some((x) => x.notices.some((n) => n.pending));
    const earlier = stopped ? p.messages.map((x) => ({ ...x, notices: x.notices.filter((n) => !n.pending) })) : p.messages;
    if (stopped) notices.push({ text: AI_STOPPED });
    const m = toMessage(index, replyText, ra.analysis, { clientName: replyThread ? replyClient : null, notices, sent, numbered: ra.numbered });
    setProject({ ...rebuilt(p, [...earlier, m], p.choices), sent: null });
    setReplyOpen(false);
    setActiveIds([]);
    go('review');
    if (useAi) void upgrade(m);
    return true;
  };

  const choose = (id: string, choice: Choice) => setProject((cur) => (cur ? rebuilt(cur, cur.messages, { ...cur.choices, [id]: choice }) : cur));

  const onBriefChange = (b: Brief) => setProject((cur) => (cur ? { ...cur, brief: b, edits: trackEdits(cur.edits, cur.brief, b) } : cur));

  /** The questions were copied: keep exactly what was sent, so numbered replies match it. */
  const onCopied = (finishSent: FinishLine[]) => setProject((cur) => (cur ? { ...cur, sent: snapshotQuestions(cur.brief, finishSent, cur.autoBrief) } : cur));

  const copyFollowUp = async () => {
    const p = projectRef.current;
    if (!p) return;
    const sentFinish = includeFinish ? finish : [];
    const ok = await copyText(formatFollowUp(p.brief, 'whatsapp', sentFinish));
    if (ok) onCopied(sentFinish);
    setFollowToast(ok ? 'Follow-up copied' : 'Could not copy. Open the brief and copy from there.');
    window.setTimeout(() => setFollowToast(null), 2500);
  };

  const startNew = () => {
    aiCall.cancel();
    clearState();
    setText('');
    setChosenClient(null);
    setProject(null);
    setError(null);
    setReplyOpen(false);
    setReplyError(null);
    setActiveIds([]);
    setConfirmNew(false);
    go('paste');
  };

  const openReply = () => {
    setReplyError(null);
    setReplyOpen(true);
    go('review');
  };

  const staleNote = stale ? (
    <p className="notice notice-warn">
      The request was edited. Press <strong>Review request</strong> to update the review and brief
      {project && (project.messages.length > 1 || hasEdits(project)) ? ' (you will be asked first, because this starts over)' : ''}.
    </p>
  ) : null;

  const messageTexts = project?.messages.map((m) => ({ index: m.index, text: m.text, clientName: m.clientName })) ?? [];
  const latestNotices = project ? project.messages[project.messages.length - 1].notices : [];
  const improving = latestNotices.some((n) => n.pending);
  const shownPoints = view ? [...view.analysis.points, ...view.openConflicts.flatMap((c) => (c.applied ? [c.old] : [c.old, c.new]))] : [];
  const canStartNew = !!project || text.trim().length > 0;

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
        <div className="header-actions">
          {privateMode && <span className="badge">Private mode</span>}
          {canStartNew &&
            (confirmNew ? (
              <span className="confirm-new" role="group" aria-label="Confirm start new project">
                <span className="hint">Clear this project?</span>
                <button type="button" className="btn btn-small btn-danger" onClick={startNew}>
                  Yes, start new
                </button>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirmNew(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirmNew(true)}>
                Start new project
              </button>
            ))}
        </div>
      </header>

      {project && (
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

      <main className={`app-main workspace show-${screen}${project ? ' has-result' : ''}${stale ? ' is-stale' : ''}`}>
        <div className="col col-paste">
          <StepLabel i={0} />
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
            improving={improving}
            onReview={review}
          />
        </div>
        {project && view && score && (
          <>
            <div className="col col-review">
              <StepLabel i={1} />
              {staleNote}
              <ReviewScreen
                view={view}
                messages={messageTexts}
                notices={latestNotices}
                activeIds={activeIds}
                onActivate={setActiveIds}
                onOpenBrief={() => go('brief')}
                onRetryAi={privateMode ? undefined : retryAi}
                onChoose={choose}
                onOpenReply={openReply}
                replyPanel={
                  replyOpen ? (
                    <ReplyPanel
                      replyCount={project.messages.length - 1}
                      privateMode={privateMode}
                      error={replyError}
                      onSubmit={addReply}
                      onCancel={() => setReplyOpen(false)}
                    />
                  ) : null
                }
                onCopyFollowUp={project.messages.length > 1 ? copyFollowUp : undefined}
                copyStatus={followToast}
                score={score}
                previousScore={previousScore}
              />
            </div>
            <div className="col col-brief">
              <StepLabel i={2} />
              {staleNote}
              <BriefScreen
                brief={project.brief}
                onChange={onBriefChange}
                points={shownPoints}
                messages={messageTexts}
                activeIds={activeIds}
                onActivate={setActiveIds}
                onCopied={onCopied}
                onAddReply={openReply}
                finish={finish}
                includeFinish={includeFinish}
                onIncludeFinish={(v) => setProject((cur) => (cur ? { ...cur, includeFinish: v } : cur))}
                ready={score.ready}
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** The step name above each column on wide screens, where the step buttons are not shown. */
function StepLabel({ i }: { i: number }) {
  return (
    <p className="col-step" aria-hidden="true">
      {STEPS[i].label}
    </p>
  );
}

function droppedText(n: number): string {
  return `${n} AI finding${n === 1 ? ' was' : 's were'} removed because ${n === 1 ? 'it' : 'they'} did not pass the evidence check (quote not in the client's words, about something not decided yet, or filed under a decision it does not mention).`;
}
