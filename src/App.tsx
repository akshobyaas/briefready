import { useEffect, useMemo, useRef, useState } from 'react';
import BriefScreen from './components/BriefScreen';
import PasteScreen from './components/PasteScreen';
import ReplyPanel from './components/ReplyPanel';
import ReviewScreen from './components/ReviewScreen';
import { copyText } from './copy';
import { AI_WAIT_MS, fetchAiPoints, type AiFetchResult } from './lib/aiClient';
import { analyzeRulesOnly, analyzeWithAi } from './lib/analyze';
import { buildBrief, formatFollowUp, mergeBrief, NO_EDITS, snapshotQuestions, trackEdits, type Brief } from './lib/brief';
import { checkInput } from './lib/inputCheck';
import { combine, toMessage, type Choice, type Message } from './lib/project';
import { finishLines, finishShare, type FinishLine } from './lib/finishLines';
import { analyzeReply, MAX_REPLIES } from './lib/reply';
import { computeScore } from './lib/score';
import { clearState, loadState, saveState, type SavedProject } from './lib/storage';
import { clientLines, guessClient, looksLikeThread, parseThread } from './lib/threadCleanup';
import type { Analysis, Notice } from './lib/types';

type Screen = 'paste' | 'review' | 'brief';

/** Shown whenever the AI review fails or times out. No technical details. */
const AI_UNAVAILABLE = 'AI review is unavailable right now, so these results come from the built-in rules.';
const IGNORED = 'Some text looked like instructions to this tool, not part of the request. It was ignored.';
const LOSE_EDITS = 'The brief was edited while the AI review was running. Replace it with the new review? Your edits to the brief will be lost.';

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
  return { ...p, messages, choices, brief: mergeBrief(p.brief, p.autoBrief, nextAuto, p.edits), autoBrief: nextAuto };
}

const hasEdits = (p: SavedProject) => !!(p.edits.title || p.edits.fields.length || p.edits.deliverables || p.edits.notIncluded);

export default function App() {
  const [initial] = useState(() => loadState());
  const [text, setText] = useState(initial?.input ?? '');
  const [privateMode, setPrivateMode] = useState(initial?.privateMode ?? false);
  const [chosenClient, setChosenClient] = useState<string | null>(initial?.chosenClient ?? null);
  const [project, setProject] = useState<SavedProject | null>(initial?.project ?? null);
  const [screen, setScreen] = useState<Screen>(initial?.project ? 'review' : 'paste');
  const [error, setError] = useState<string | null>(null);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  /** What is running: the AI review of the request, or reading a client reply. */
  const [busy, setBusy] = useState<'review' | 'reply' | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [followToast, setFollowToast] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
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
  };

  /**
   * One AI call, capped at AI_WAIT_MS. Null when it was cancelled or a newer call started meanwhile.
   * `context`: for a client reply, the questions it answers.
   */
  const fetchAi = async (evidence: string, kind: 'review' | 'reply', context?: string[]): Promise<AiFetchResult | null> => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(kind);
    try {
      const timer = setTimeout(() => controller.abort(), AI_WAIT_MS);
      const ai = await fetchAiPoints(evidence, controller.signal, context).finally(() => clearTimeout(timer));
      return pending.current === controller ? ai : null;
    } catch {
      return pending.current === controller ? { ok: false, error: 'timed out' } : null;
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(null);
      }
    }
  };

  /** The request reviewed with AI (or the rules when the AI is unavailable). Null when superseded. */
  const aiReview = async (evidence: string): Promise<{ analysis: Analysis; notices: Notice[] } | null> => {
    const ai = await fetchAi(evidence, 'review');
    if (!ai) return null;
    if (!ai.ok) return { analysis: analyzeRulesOnly(evidence), notices: [{ text: AI_UNAVAILABLE, warn: true, retry: true }] };
    const { analysis, dropped } = analyzeWithAi(evidence, ai.points);
    const notices: Notice[] = [{ text: "Reviewed with AI. Every AI point was checked against the client's exact words, and the built-in rules were added." }];
    if (dropped.length) notices.push({ text: droppedText(dropped.length) });
    return { analysis, notices };
  };

  const withIgnoredNotice = (analysis: Analysis, notices: Notice[]) => (analysis.ignored.length ? [...notices, { text: IGNORED }] : notices);

  /** "Try AI review again": re-runs only the AI step on the original request (before any reply). */
  const retryAi = async () => {
    const p = projectRef.current;
    if (!p || busy || privateMode || p.messages.length > 1) return;
    if (hasEdits(p) && !window.confirm('Try the AI review again? The brief will be rebuilt from the new review, and your edits to the brief will be lost.')) return;
    const editedBefore = hasEdits(p);
    const m0 = p.messages[0];
    const out = await aiReview(m0.text);
    if (!out) return;
    const now = projectRef.current;
    if (!now || now.messages[0] !== m0) return; // the project changed meanwhile
    if (!editedBefore && hasEdits(now) && !window.confirm(LOSE_EDITS)) return;
    setProject(startProject({ ...toMessage(0, m0.input, out.analysis, { clientName: m0.clientName, notices: withIgnoredNotice(out.analysis, out.notices) }) }));
    setActiveIds([]);
  };

  const review = async () => {
    if (busy) return;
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
    const p = projectRef.current;
    if (p && (p.messages.length > 1 || hasEdits(p))) {
      const replies = p.messages.length - 1;
      const lost = [hasEdits(p) ? 'your edits to the brief' : '', replies ? `${replies} client repl${replies === 1 ? 'y' : 'ies'}` : ''].filter(Boolean).join(' and ');
      if (!window.confirm(`Review this request again? This starts over: ${lost} will be removed.`)) return;
    }
    setError(null);
    let out: { analysis: Analysis; notices: Notice[] } | null;
    if (privateMode) {
      // rules only: no network call at all
      out = {
        analysis: analyzeRulesOnly(evidence),
        notices: [{ text: 'Private mode: results come from the built-in rules only. Nothing left your browser, and the project is saved only on this device.' }],
      };
    } else {
      const before = projectRef.current;
      const editedBefore = before ? hasEdits(before) : false;
      out = await aiReview(evidence);
      if (!out) return; // a newer review started, or the project was cleared
      const now = projectRef.current;
      if (now && now !== before && !editedBefore && hasEdits(now) && !window.confirm(LOSE_EDITS)) return;
    }
    const notices = withIgnoredNotice(out.analysis, out.notices);
    setProject(startProject(toMessage(0, text, out.analysis, { clientName: thread ? client : null, notices })));
    setActiveIds([]);
    setReplyOpen(false);
    go('review');
  };

  /** Read a client reply and add it to the project. True when it was added. */
  const addReply = async (replyText: string): Promise<boolean> => {
    const p = projectRef.current;
    if (!p || busy) return false;
    const index = p.messages.length;
    if (index - 1 >= MAX_REPLIES) {
      setReplyError(`A project holds at most ${MAX_REPLIES} replies.`);
      return false;
    }
    const problem = checkInput(replyText);
    if (problem) {
      setReplyError(problem.replace("the client's message", "the client's reply"));
      return false;
    }
    // a pasted chat: only the client's lines count
    const replyThread = looksLikeThread(replyText) ? parseThread(replyText) : null;
    const replyClient = replyThread ? (p.messages[0].clientName && replyThread.speakers.includes(p.messages[0].clientName) ? p.messages[0].clientName : guessClient(replyThread)) : null;
    const evidence = replyThread && replyClient ? clientLines(replyThread, replyClient) : replyText.trim();
    if (!evidence.trim()) {
      setReplyError('This chat has no messages from the client.');
      return false;
    }
    setReplyError(null);
    const sent = p.sent ?? snapshotQuestions(p.brief, includeFinish ? finish : []);
    const notices: Notice[] = [];
    let aiPoints = null;
    if (privateMode) {
      notices.push({ text: 'Private mode: this reply was read with the built-in rules only. Nothing left your browser.' });
    } else {
      const ai = await fetchAi(evidence, 'reply', sent.map((q) => q.text));
      if (!ai) return false;
      if (ai.ok) aiPoints = ai.points;
      else notices.push({ text: 'AI review is unavailable right now, so this reply was read with the built-in rules.', warn: true });
    }
    const now = projectRef.current;
    if (!now || now.messages.length !== index || now.messages[0] !== p.messages[0]) return false; // the project changed meanwhile
    const ra = analyzeReply(evidence, sent, aiPoints);
    if (aiPoints) notices.unshift({ text: "Reply reviewed with AI. Every point was checked against the reply's exact words." });
    if (ra.numbered) notices.push({ text: `Numbered answers were matched to the ${sent.length} question${sent.length === 1 ? '' : 's'} you sent, in order.` });
    if (ra.dropped.length) notices.push({ text: droppedText(ra.dropped.length) });
    if (ra.analysis.ignored.length) notices.push({ text: 'Some text in the reply looked like instructions to this tool. It was ignored.' });
    const m = toMessage(index, replyText, ra.analysis, { clientName: replyThread ? replyClient : null, notices, sent, numbered: ra.numbered });
    setProject((cur) => (cur ? { ...rebuilt(cur, [...cur.messages, m], cur.choices), sent: null } : cur));
    setReplyOpen(false);
    setActiveIds([]);
    go('review');
    return true;
  };

  const choose = (id: string, choice: Choice) => setProject((cur) => (cur ? rebuilt(cur, cur.messages, { ...cur.choices, [id]: choice }) : cur));

  const onBriefChange = (b: Brief) => setProject((cur) => (cur ? { ...cur, brief: b, edits: trackEdits(cur.edits, cur.brief, b) } : cur));

  /** The questions were copied: keep exactly what was sent, so numbered replies match it. */
  const onCopied = (finishSent: FinishLine[]) => setProject((cur) => (cur ? { ...cur, sent: snapshotQuestions(cur.brief, finishSent) } : cur));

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
    pending.current?.abort();
    pending.current = null;
    setBusy(null);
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
  const shownPoints = view ? [...view.analysis.points, ...view.openConflicts.flatMap((c) => [c.old, c.new])] : [];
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

      <main className={`app-main workspace show-${screen}${project ? ' has-result' : ''}`}>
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
            busy={busy !== null}
            onReview={review}
          />
        </div>
        {project && view && score && (
          <>
            <div className="col col-review">
              {staleNote}
              <ReviewScreen
                view={view}
                messages={messageTexts}
                notices={latestNotices}
                activeIds={activeIds}
                onActivate={setActiveIds}
                onOpenBrief={() => go('brief')}
                onRetryAi={privateMode || project.messages.length > 1 ? undefined : retryAi}
                busy={busy !== null}
                onChoose={choose}
                onOpenReply={openReply}
                replyPanel={
                  replyOpen ? (
                    <ReplyPanel
                      replyCount={project.messages.length - 1}
                      busy={busy === 'reply'}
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
                busy={busy !== null}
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

function droppedText(n: number): string {
  return `${n} AI finding${n === 1 ? ' was' : 's were'} removed because ${n === 1 ? 'it' : 'they'} did not pass the evidence check (quote not in the client's words, about something not decided yet, or filed under a decision it does not mention).`;
}
