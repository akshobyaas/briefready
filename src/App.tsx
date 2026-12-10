import { useMemo, useState } from 'react';
import PasteScreen from './components/PasteScreen';
import ReviewScreen from './components/ReviewScreen';
import { analyzeRulesOnly } from './lib/analyze';
import { checkInput } from './lib/inputCheck';
import { clientLines, guessClient, looksLikeThread, parseThread } from './lib/threadCleanup';
import type { Analysis } from './lib/types';

export default function App() {
  const [text, setText] = useState('');
  const [privateMode, setPrivateMode] = useState(false);
  const [chosenClient, setChosenClient] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ analysis: Analysis; notices: string[]; clientName: string | null } | null>(null);

  const thread = useMemo(() => (looksLikeThread(text) ? parseThread(text) : null), [text]);
  const client = thread ? (chosenClient && thread.speakers.includes(chosenClient) ? chosenClient : guessClient(thread)) : null;

  const review = () => {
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
    setError(null);
    const analysis = analyzeRulesOnly(evidence);
    const notices: string[] = [];
    if (!privateMode) notices.push('AI review is not connected yet, so these results come from the built-in rules only.');
    if (analysis.ignored.length)
      notices.push('Some text looked like instructions to this tool, not part of the request. It was ignored.');
    setResult({ analysis, notices, clientName: thread ? client : null });
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="app">
      <header className="app-header">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setResult(null);
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            ✓
          </span>
          BriefReady
        </a>
        {privateMode && <span className="badge">Private mode</span>}
      </header>
      <main className="app-main">
        {result ? (
          <ReviewScreen analysis={result.analysis} notices={result.notices} clientName={result.clientName} onBack={() => setResult(null)} />
        ) : (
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
            onReview={review}
          />
        )}
      </main>
    </div>
  );
}
