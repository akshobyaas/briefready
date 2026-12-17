import { expect, test, type Page } from '@playwright/test';
import { addReply, EX2, EX4, open, paste, R1, readiness, review, setPrivate } from './helpers';

/** Mock /api/analyze with calls the test answers by hand, in any order. */
async function heldAi(page: Page) {
  const calls: { text: string; answer: (statement: string, quote: string) => Promise<void> }[] = [];
  await page.route('**/api/analyze', (route) => {
    calls.push({
      text: route.request().postDataJSON().text,
      answer: (statement, quote) =>
        route
          .fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ points: [{ label: 'Confirmed', decision: 'other', statement, quote }] }) })
          .catch(() => {}), // the app cancelled it
    });
  });
  return calls;
}

/** Make cancelled calls answer anyway: a response that was already on its way. */
const ignoreAborts = (page: Page) =>
  page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = (url, init) => real(url, { ...init, signal: undefined });
  });

const pending = (page: Page) => page.locator('.notice-pending');
const reviewScreen = (page: Page) => page.locator('.review-screen');
const cancelled = (page: Page) => {
  const list: string[] = [];
  page.on('requestfailed', (r) => r.url().includes('/api/analyze') && list.push(r.postDataJSON().text));
  return list;
};

test.describe('the user can keep working while the AI runs', () => {
  test('a reply added during the AI review cancels it, and only the reply is sent', async ({ page }) => {
    const aborted = cancelled(page);
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect(pending(page)).toContainText('Improving with AI');
    await expect(page.getByRole('button', { name: 'Review request' })).toBeEnabled();
    for (const b of await page.getByRole('button', { name: '+ Add client reply' }).all()) await expect(b).toBeEnabled();

    await addReply(page, R1);
    await expect(page.locator('.timeline')).toContainText('Reply 1');
    await expect(readiness(page)).toHaveText('Ready to quote');
    await expect.poll(() => aborted).toEqual([EX2]);
    await expect.poll(() => calls.map((c) => c.text)).toEqual([EX2, R1]);
    await expect(page.getByText(/AI review of the earlier message was stopped/)).toBeVisible();

    await calls[1].answer('REPLY POINT', 'for our shop opening');
    await expect(page.getByText(/Reply improved with AI/)).toBeVisible();
    await expect(pending(page)).toHaveCount(0);
    await expect(page.locator('.timeline li')).toHaveCount(2);
  });

  test('a second reply can be added while the first is still being improved', async ({ page }) => {
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await addReply(page, R1);
    await addReply(page, 'Ravi will give the final approval.');
    await expect(page.locator('.timeline li')).toHaveCount(3);
    await expect.poll(() => calls.length).toBe(3);
  });

  test('reviewing a changed request during the AI review cancels the first call', async ({ page }) => {
    const aborted = cancelled(page);
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect.poll(() => calls.length).toBe(1);
    await paste(page, EX4);
    await review(page);
    await expect(page.locator('.group-excluded')).toContainText('No login needed');
    await expect.poll(() => aborted).toEqual([EX2]);
    await expect.poll(() => calls.map((c) => c.text)).toEqual([EX2, EX4]);
    await calls[1].answer('NEW POINT', 'my yoga classes');
    await expect(page.getByText(/Improved with AI/)).toBeVisible();
  });

  test('reviewing in private mode during the AI review cancels the call and sends nothing new', async ({ page }) => {
    const aborted = cancelled(page);
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect.poll(() => calls.length).toBe(1);
    await setPrivate(page, true);
    await paste(page, EX4);
    await review(page);
    await expect(page.getByText(/Private mode: results come from the built-in rules only/)).toBeVisible();
    await expect.poll(() => aborted).toEqual([EX2]);
    await expect(pending(page)).toHaveCount(0);
    expect(calls).toHaveLength(1);
  });

  test('a late AI answer never overwrites a newer review', async ({ page }) => {
    await ignoreAborts(page);
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect.poll(() => calls.length).toBe(1);
    await paste(page, EX4);
    await review(page);
    await expect.poll(() => calls.length).toBe(2);

    // the old answer lands first: still waiting for the new one
    const late = page.waitForResponse('**/api/analyze');
    await calls[0].answer('STALE POINT', 'my clothing business');
    await (await late).finished();
    await page.waitForTimeout(200);
    await expect(pending(page)).toHaveCount(1);
    await expect(reviewScreen(page)).not.toContainText('STALE POINT');

    await calls[1].answer('NEW POINT', 'my yoga classes');
    await expect(reviewScreen(page)).toContainText('NEW POINT');
    await expect(reviewScreen(page)).not.toContainText('STALE POINT');
  });

  test('a late AI answer for the request never overwrites an added reply', async ({ page }) => {
    await ignoreAborts(page);
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await addReply(page, R1);
    await expect.poll(() => calls.length).toBe(2);
    await calls[1].answer('REPLY POINT', 'for our shop opening');
    await expect(page.getByText(/Reply improved with AI/)).toBeVisible();

    const late = page.waitForResponse('**/api/analyze');
    await calls[0].answer('STALE POINT', 'my clothing business');
    await (await late).finished();
    await page.waitForTimeout(200);
    await expect(page.locator('.timeline li')).toHaveCount(2);
    await expect(readiness(page)).toHaveText('Ready to quote');
    await expect(reviewScreen(page)).not.toContainText('STALE POINT');
  });

  test('double-clicking Add reply while the AI runs adds one reply and sends it once', async ({ page }) => {
    const calls = await heldAi(page);
    await open(page);
    await paste(page, EX2);
    await review(page);
    await page.getByRole('button', { name: '+ Add client reply' }).first().click();
    await page.getByRole('textbox', { name: /Client reply 1/ }).fill(R1);
    await page.getByRole('button', { name: 'Add reply' }).dblclick();
    await expect(page.locator('.timeline li')).toHaveCount(2);
    await page.waitForTimeout(300);
    expect(calls.map((c) => c.text)).toEqual([EX2, R1]);
  });
});
