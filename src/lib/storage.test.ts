import { describe, expect, it } from 'vitest';
import { analyzeRulesOnly } from './analyze';
import { buildBrief, NO_EDITS } from './brief';
import { EXAMPLES } from './examples';
import { combine, toMessage } from './project';
import { loadState, parseSaved, saveState, STORAGE_KEY, type SavedState } from './storage';

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
    removeItem: (k: string) => {
      delete data[k];
    },
  };
}

function sample(): SavedState {
  const text = EXAMPLES[2].text;
  const messages = [toMessage(0, text, analyzeRulesOnly(text))];
  const brief = buildBrief(combine(messages).analysis);
  return { v: 1, input: text, privateMode: true, chosenClient: null, project: { messages, choices: {}, sent: null, brief, autoBrief: brief, edits: NO_EDITS } };
}

describe('saving the project in local storage', () => {
  it('round-trips a saved project', () => {
    const store = memory();
    expect(saveState(sample(), store)).toBe(true);
    const back = loadState(store)!;
    expect(back.input).toBe(EXAMPLES[2].text);
    expect(back.project!.messages[0].points.length).toBeGreaterThan(0);
    expect(back.project!.brief.title).toBe(sample().project!.brief.title);
  });

  it('ignores and removes corrupt data', () => {
    for (const bad of ['{not json', '"hello"', '{"v":2}', JSON.stringify({ ...sample(), project: { messages: [] } }), 'null']) {
      const store = memory({ [STORAGE_KEY]: bad });
      expect(loadState(store)).toBeNull();
    }
    const store = memory({ [STORAGE_KEY]: '{oops' });
    loadState(store);
    expect(store.data[STORAGE_KEY]).toBeUndefined();
  });

  it('rejects messages out of order', () => {
    const s = sample();
    s.project!.messages[0] = { ...s.project!.messages[0], index: 3 };
    expect(parseSaved(JSON.stringify(s))).toBeNull();
  });

  it('never throws when storage itself fails', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadState(broken)).toBeNull();
    expect(saveState(sample(), broken)).toBe(false);
  });
});
