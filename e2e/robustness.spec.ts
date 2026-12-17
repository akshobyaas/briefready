import { expect, test } from '@playwright/test';
import { addReply, EX2, mockAi, open, paste, R1, readiness, review, setPrivate } from './helpers';

const error = (page: import('@playwright/test').Page) => page.locator('.paste-form .error');

test.describe('input checks: a clear message, never a blank screen', () => {
  for (const [name, text, message] of [
    ['empty', '   ', /Paste the client's message first/],
    ['under 10 characters', 'hi there', /too short/],
    ['over 5,000 characters', 'word '.repeat(1001), /over 5,000 characters/],
    ['emoji only', '🙏🙏🙏🙏🙏🙏🙏🙏🙏🙏🙏', /no words to read/],
    ['a chat with only your own messages', '[09/12, 10:02] Me: hi\n[09/12, 10:03] Me: what do you need?', /only has your own messages/],
  ] as const) {
    test(name, async ({ page }) => {
      const ai = await mockAi(page, 'fail');
      await open(page);
      await paste(page, text);
      await review(page);
      await expect(error(page)).toContainText(message);
      await expect(readiness(page)).toHaveCount(0);
      expect(ai.calls).toBe(0);
    });
  }

  test('gibberish gets a review with a friendly "nothing found" notice, and no AI call', async ({ page }) => {
    const ai = await mockAi(page, 'fail');
    await open(page);
    await paste(page, 'asdkjh qwlekj zxmcnb');
    await review(page);
    await expect(page.getByText(/No project details were found/)).toBeVisible();
    await expect(page.locator('.group-missing')).toBeVisible();
    await expect(page.locator('.notice-pending')).toHaveCount(0);
    expect(ai.calls).toBe(0);
    // a reply with nothing in it is not sent either
    await addReply(page, 'qwlekj zxmcnb asdkjh');
    await expect(page.getByText(/Nothing about the project was found in this reply/)).toBeVisible();
    await page.waitForTimeout(200);
    expect(ai.calls).toBe(0);
  });

  test('a request in all capitals is read normally', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await paste(page, 'NEED A WEBSITE FOR MY BAKERY ASAP. BUDGET 15K. NO LOGIN.');
    await review(page);
    await expect(page.locator('.group-confirmed')).toContainText('WEBSITE FOR MY BAKERY');
    await expect(page.locator('.group-excluded')).toContainText('NO LOGIN');
  });

  test('reply checks: empty, short and too long', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await page.getByRole('button', { name: '+ Add client reply' }).first().click();
    const box = page.getByRole('textbox', { name: /Client reply 1/ });
    const err = page.locator('.reply-panel .error');
    for (const [text, msg] of [['', /reply first/], ['ok', /too short/], ['x '.repeat(2600), /over 5,000/]] as const) {
      await box.fill(text);
      await page.getByRole('button', { name: 'Add reply' }).click();
      await expect(err).toContainText(msg);
    }
    await expect(page.locator('.timeline')).toHaveCount(0);
  });
});

test.describe('AI problems fall back to the rules, never hang', () => {
  for (const mode of ['missing', 'badjson', 'fail'] as const) {
    test(`AI ${mode}`, async ({ page }) => {
      await mockAi(page, mode);
      await open(page);
      await paste(page, EX2);
      await review(page);
      await expect(readiness(page)).toHaveText('Not ready to quote');
      await expect(page.getByText(/AI review is unavailable right now/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try AI review again' })).toBeEnabled();
    });
  }

  test('AI slow: rules result at once, fallback notice within 25 seconds', async ({ page }) => {
    await mockAi(page, { slowMs: 35_000 });
    await open(page);
    await paste(page, EX2);
    const started = Date.now();
    await review(page);
    await expect(readiness(page)).toHaveText('Not ready to quote', { timeout: 1000 });
    await expect(page.getByText(/AI review is unavailable right now/)).toBeVisible({ timeout: 27_000 });
    expect(Date.now() - started).toBeLessThan(27_000);
    await expect(page.getByRole('button', { name: 'Review request' })).toBeEnabled();
  });

  test('rate limited: a friendly notice, rules still work', async ({ page }) => {
    await mockAi(page, 'ratelimit');
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect(page.getByText(/AI is paused for a while/)).toBeVisible();
    await expect(page.locator('.group-unclear')).toContainText('affordable');
  });
});

test.describe('no double runs', () => {
  test('double-clicking Review request runs one review', async ({ page }) => {
    const ai = await mockAi(page, { delayMs: 800, points: [] });
    await open(page);
    await paste(page, EX2);
    await page.getByRole('button', { name: 'Review request' }).dblclick();
    await expect(page.getByText(/Improved with AI/)).toBeVisible({ timeout: 8000 });
    expect(ai.calls).toBe(1);
  });

  test('double-clicking Add reply adds one reply', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await page.getByRole('button', { name: '+ Add client reply' }).first().click();
    await page.getByRole('textbox', { name: /Client reply 1/ }).fill(R1);
    await page.getByRole('button', { name: 'Add reply' }).dblclick();
    await expect(page.locator('.timeline li')).toHaveCount(2);
    await expect(page.locator('.timeline')).not.toContainText('Reply 2');
  });

  test('double-clicking Copy copies once and keeps one snapshot', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await page.getByRole('button', { name: 'Copy for WhatsApp' }).dblclick();
    await expect(page.getByText('Copied for WhatsApp')).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.match(/\*Brief:/g)).toHaveLength(1);
  });
});

test.describe('refresh and saved data', () => {
  test('refresh after results restores the project', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await addReply(page, R1);
    await expect(readiness(page)).toHaveText('Ready to quote');
    await page.reload();
    await expect(readiness(page)).toHaveText('Ready to quote');
    await expect(page.locator('.timeline')).toContainText('Reply 1');
    await expect(page.getByRole('textbox', { name: 'Client request' })).toHaveValue(EX2);
  });

  test('refresh while the AI is working keeps the rules result and offers to try again', async ({ page }) => {
    await mockAi(page, { slowMs: 30_000 });
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect(page.locator('.notice-pending')).toBeVisible();
    await page.reload();
    await expect(readiness(page)).toHaveText('Not ready to quote');
    await expect(page.getByText(/AI review was interrupted/)).toBeVisible();
    await expect(page.locator('.notice-pending')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try AI review again' })).toBeEnabled();
  });

  test('corrupt saved data is ignored: clean start', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('briefready.project.v1', '{"v":1,"project":{"messages":[{"oops":1}]}'));
    await page.reload();
    await expect(page.getByRole('heading', { name: /Turn a vague client request/ })).toBeVisible();
    await expect(readiness(page)).toHaveCount(0);
  });

  test('Start new project clears everything', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await page.getByRole('button', { name: 'Start new project' }).click();
    await page.getByRole('button', { name: 'Yes, start new' }).click();
    await expect(page.getByRole('textbox', { name: 'Client request' })).toHaveValue('');
    await expect(readiness(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Client request' })).toHaveValue('');
  });
});

test.describe('first visit, keyboard and phone', () => {
  test('the empty screen says what to paste and offers an example', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await expect(page.getByPlaceholder('Paste client message, WhatsApp thread or call notes')).toBeVisible();
    await page.getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('listitem').filter({ hasText: 'Very vague' }).click();
    await expect(page.getByRole('textbox', { name: 'Client request' })).toHaveValue(/Need a website for my business ASAP/);
  });

  test('the whole flow works with the keyboard only', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await page.getByRole('textbox', { name: 'Client request' }).focus();
    await page.keyboard.type('Need a website for my bakery by 10 Jan. Budget 15k.');
    // Tab to the Private mode switch and turn it on, then to Review request
    let found = false;
    for (let i = 0; i < 10 && !found; i++) {
      await page.keyboard.press('Tab');
      found = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() === 'Review request');
    }
    expect(found).toBe(true);
    await page.keyboard.press('Enter');
    await expect(readiness(page)).toBeVisible();
    // every button is reachable by Tab (none removed from the tab order)
    const unreachable = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.tabIndex < 0 && !b.disabled).length);
    expect(unreachable).toBe(0);
  });

  test('usable at 360 px wide', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX2);
    await review(page);
    await expect(readiness(page)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await addReply(page, R1);
    await expect(readiness(page)).toHaveText('Ready to quote');
    await page.getByRole('button', { name: '3 Brief' }).click();
    await expect(page.getByRole('button', { name: 'Copy for WhatsApp' })).toBeVisible();
    const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow2).toBeLessThanOrEqual(0);
  });
});

test('360px: "+ Add client reply" is never behind the "Open brief" bar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockAi(page, { points: [] });
  await open(page);
  await paste(page, EX2);
  await review(page);
  const reply = page.getByRole('button', { name: '+ Add client reply' });
  await expect(reply).toHaveCount(1);
  for (const top of [0, 300, 99999]) {
    await page.evaluate((y) => window.scrollTo(0, y), top);
    await expect(reply).toBeInViewport({ ratio: 1 });
    // what is drawn at its centre is the button itself
    expect(await reply.evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; })).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await reply.click();
  await expect(page.getByRole('textbox', { name: /Client reply 1/ })).toBeFocused();
  await expect(reply).toHaveCount(0);
});
