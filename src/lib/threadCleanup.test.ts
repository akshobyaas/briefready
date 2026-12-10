import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { clientLines, guessClient, looksLikeThread, parseThread } from './threadCleanup';

const thread7 = EXAMPLES[6].text;

describe('thread cleanup', () => {
  it('recognises a WhatsApp thread and not a plain message', () => {
    expect(looksLikeThread(thread7)).toBe(true);
    expect(looksLikeThread(EXAMPLES[2].text)).toBe(false);
    expect(looksLikeThread('Meeting at 10:30: discuss the site')).toBe(false);
  });

  it('strips timestamps and detects speakers in order', () => {
    const t = parseThread(thread7);
    expect(t.speakers).toEqual(['Priya', 'Me', 'Ramesh']);
    expect(t.messages[0]).toEqual({ speaker: 'Priya', text: 'Hi, need a site for my bakery' });
    expect(t.messages.every((m) => !/\d{1,2}:\d{2}/.test(m.text))).toBe(true);
  });

  it('guesses the first speaker who is not "Me" as the client', () => {
    expect(guessClient(parseThread('[1/1, 9:00] Me: hi\n[1/1, 9:01] Anil: need a site'))).toBe('Anil');
    expect(guessClient(parseThread(thread7))).toBe('Priya');
  });

  it("keeps only the client's lines", () => {
    const lines = clientLines(parseThread(thread7), 'Priya');
    expect(lines).toBe('Hi, need a site for my bakery\nmenu and photos. maybe online orders later\nbudget around 10-12k');
    expect(lines).not.toMatch(/blog/);
  });

  it('handles Android exports, continuation lines and media placeholders', () => {
    const t = parseThread(
      [
        '12/09/24, 10:02 pm - Priya: need a site',
        'with a menu page',
        '12/09/24, 10:03 pm - Priya: <Media omitted>',
        '12/09/24, 10:04 pm - You: ok',
      ].join('\n'),
    );
    expect(t.speakers).toEqual(['Priya', 'You']);
    expect(clientLines(t, 'Priya')).toBe('need a site\nwith a menu page');
  });
});
