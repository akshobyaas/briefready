import { expect, type Page, type Route } from '@playwright/test';

export const EX2 = 'I need a simple website like Amazon for my clothing business. It should be affordable and ready next week.';
export const EX4 = 'Simple site for my yoga classes. No login needed and no online payments, people will just WhatsApp me to book. Want it in 2 weeks.';
export const R1 = "1. Just a catalogue, customers WhatsApp us to order 2. 5 pages 3. Under 10k 4. Launch on 1 Jan for our shop opening 5. I'll send the photos";

type Mode = 'fail' | 'missing' | 'badjson' | 'ratelimit' | { slowMs: number } | { points: unknown[]; delayMs?: number };

/** Mock /api/analyze. Returns a counter of calls. */
export async function mockAi(page: Page, mode: Mode): Promise<{ calls: number }> {
  const counter = { calls: 0 };
  await page.route('**/api/analyze', async (route: Route) => {
    counter.calls++;
    if (mode === 'fail') return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'AI review failed: test.' }) });
    if (mode === 'missing') return route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not found</h1>' });
    if (mode === 'badjson') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"points": [ oops' });
    if (mode === 'ratelimit') return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'Too many', rateLimited: true }) });
    if ('slowMs' in mode) {
      await new Promise((r) => setTimeout(r, mode.slowMs));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ points: [] }) }).catch(() => {});
    }
    if (mode.delayMs) await new Promise((r) => setTimeout(r, mode.delayMs));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ points: mode.points }) }).catch(() => {});
  });
  return counter;
}

/** Fresh start: no saved project. */
export async function open(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole('heading', { name: /Turn a vague client request/ })).toBeVisible();
}

export async function setPrivate(page: Page, on: boolean) {
  const box = page.getByRole('checkbox', { name: /Private mode/ });
  if ((await box.isChecked()) !== on) await page.locator('.toggle').click();
  await expect(box).toBeChecked({ checked: on });
}

export async function paste(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Client request' }).fill(text);
}

export async function review(page: Page) {
  await page.getByRole('button', { name: 'Review request' }).click();
}

export async function addReply(page: Page, text: string) {
  await page.getByRole('button', { name: '+ Add client reply' }).first().click();
  await page.getByRole('textbox', { name: /Client reply \d/ }).fill(text);
  await page.getByRole('button', { name: 'Add reply' }).click();
}

export const readiness = (page: Page) => page.locator('#review-title');
