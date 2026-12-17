import { expect, test } from '@playwright/test';
import { addReply, EX2, EX4, mockAi, open, paste, R1, readiness, review, setPrivate } from './helpers';

test.describe('main journey: paste, review, edit, copy, add reply, copy follow-up', () => {
  test('example 2 to Ready to quote after reply R1', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await paste(page, EX2);
    await review(page);
    await expect(readiness(page)).toHaveText('Not ready to quote');
    await expect(page.locator('.group-unclear')).toContainText('like Amazon');
    await expect(page.locator('.score-num')).toContainText('18');
    // the AI failed: rules result with a notice, no hang
    await expect(page.getByText(/AI review is unavailable right now/)).toBeVisible();

    // brief: edit the title and copy
    const openBrief = page.getByRole('button', { name: /Open brief/ });
    if (await openBrief.isVisible()) await openBrief.click();
    await page.locator('#brief-title-input').fill('Clothing shop website');
    await page.getByRole('button', { name: 'Copy for WhatsApp' }).click();
    await expect(page.getByText('Copied for WhatsApp')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('*Brief: Clothing shop website*');
    expect(copied).toMatch(/^1\. /m);
    expect(copied).toContain('Please reply OK once these are confirmed');

    // client reply
    await addReply(page, R1);
    await expect(readiness(page)).toHaveText('Ready to quote');
    await expect(page.locator('.timeline')).toContainText('Reply 1');
    await expect(page.locator('.group-confirmed')).toContainText('Reply 1');
    await expect(page.locator('.score-prev')).toContainText('18');
    await expect(page.locator('.group-confirmed')).not.toContainText(/payment|cart/i);
    // the edited title is kept
    await expect(page.locator('#brief-title-input')).toHaveValue('Clothing shop website');

    // follow-up with only the open questions
    await page.getByRole('button', { name: 'Copy follow-up' }).first().click();
    const follow = await page.evaluate(() => navigator.clipboard.readText());
    expect(follow).toContain('Thanks! Just a few things still open:');
    expect(follow).not.toMatch(/how many pages/i);
  });

  test('example 4 keeps login and payments Excluded (private mode, no network)', async ({ page }) => {
    const ai = await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, EX4);
    await review(page);
    await expect(page.locator('.group-excluded')).toContainText('No login needed');
    await expect(page.locator('.group-excluded')).toContainText('no online payments');
    await expect(page.getByText(/Private mode: results come from the built-in rules only/)).toBeVisible();
    await addReply(page, 'Yes WhatsApp is fine. No payments needed. Maybe 4-5 pages.');
    await expect(page.locator('.group-confirmed')).not.toContainText(/payment/i);
    await expect(page.locator('.group-unclear')).toContainText('Maybe 4-5 pages');
    expect(ai.calls).toBe(0);
  });

  test('a changed budget must be picked before it counts', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, "I'm a wedding photographer. Need a portfolio site with a gallery and a contact form. Budget up to 15k. I will send all photos by 5 Jan.");
    await review(page);
    await addReply(page, 'budget is 20k now, and 4 pages');
    await expect(page.locator('.group-changed')).toContainText('Budget range');
    await expect(readiness(page)).toHaveText('Not ready to quote');
    await page.locator('.conflict-option').nth(1).getByRole('button', { name: 'Use this' }).click();
    await expect(page.locator('.group-changed')).toHaveCount(0);
    await expect(page.locator('#field-f5')).toHaveValue(/20k/);
  });

  test('a feature dropped in a reply is Changed, left out at once, and can be kept', async ({ page }) => {
    await mockAi(page, 'fail');
    await open(page);
    await setPrivate(page, true);
    await paste(page, "I'm a wedding photographer. Need a portfolio site with a blog and a contact form. Budget up to 15k. I will send all photos by 5 Jan.");
    await review(page);
    await expect(page.locator('#field-f3')).toHaveValue(/blog/i);
    await addReply(page, 'Actually skip the blog for now, we will add it later.');
    const changed = page.locator('.group-changed');
    await expect(changed).toContainText('Earlier: Blog');
    await expect(changed).toContainText('skip the blog for now');
    await expect(page.locator('.group-excluded')).toContainText('Blog: later phase');
    await expect(page.locator('.group-unclear')).not.toContainText('later');
    await expect(page.locator('#field-f3')).not.toHaveValue(/blog/i);
    await changed.getByRole('button', { name: 'Keep it in' }).click();
    await expect(changed).toHaveCount(0);
    await expect(page.locator('#field-f3')).toHaveValue(/blog/i);
  });

  test('the AI result replaces the rules result when it arrives (rules shown first)', async ({ page }) => {
    await mockAi(page, {
      delayMs: 1500,
      points: [{ label: 'Confirmed', decision: '1', statement: 'Website for a clothing business (AI)', quote: 'website like Amazon for my clothing business' }],
    });
    await open(page);
    await paste(page, EX2);
    await review(page);
    // rules result straight away, while the AI works
    await expect(readiness(page)).toBeVisible();
    await expect(page.locator('.notice-pending')).toContainText('Improving with AI');
    await expect(page.getByRole('button', { name: 'Review request' })).toBeEnabled();
    await expect(page.getByText(/Improved with AI/)).toBeVisible({ timeout: 8000 });
    await expect(page.locator('.notice-pending')).toHaveCount(0);
  });
});
