import { expect, test, type Page } from '@playwright/test';

// The browser-level checks unit tests cannot make: the page draws, the controls reach the
// battle, and nothing errors. (An earlier game shipped a blank page that only an eye caught.)

type Hook = {
  battle: () => { time: number; units: { kind: string; order: { type: string } }[] };
  mode: () => string;
  selected: () => number[];
  advance: (s: number) => void;
};

const hook = (page: Page) =>
  page.evaluate(() => (window as unknown as { ashen: Hook }).ashen.mode());

const errorsOf = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`failed: ${r.url()}`));
  return errors;
};

// Not a black screen: sample the canvas and expect a spread of colours.
const drawsSomething = async (page: Page) => {
  const shot = await page.locator('#game').screenshot();
  const distinct = new Set<number>();
  for (let i = 0; i < shot.length; i += 97) distinct.add(shot[i]);
  return distinct.size;
};

test('the title demo draws and the battle can be commanded', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await expect(page.locator('#title h1')).toHaveText('Ashen Convoy');
  await page.waitForTimeout(2500);
  expect(await drawsSomething(page)).toBeGreaterThan(40);
  expect(await hook(page)).toBe('title');

  await page.click('#start-btn');
  await expect(page.locator('#hud')).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('#selection')).toContainText('Ardent');
  await page.click('#launch-btn');
  // Poll rather than sleep: software WebGL on CI runs the game slower than real time.
  const airborne = () =>
    page.evaluate(
      () =>
        (window as unknown as { ashen: Hook }).ashen
          .battle()
          .units.filter((u) => u.kind === 'fighter' && u.order.type !== 'docked').length,
    );
  await expect.poll(airborne, { timeout: 30_000 }).toBeGreaterThan(2);

  // Select the escorts and order them somewhere with a right click.
  await page.keyboard.press('e');
  const before = await page.evaluate(
    () => (window as unknown as { ashen: Hook }).ashen.selected().length,
  );
  expect(before).toBe(3);
  await page.mouse.click(900, 300, { button: 'right' });
  const moving = () =>
    page.evaluate(
      () =>
        (window as unknown as { ashen: Hook }).ashen
          .battle()
          .units.filter(
            (u) => (u.kind === 'frigate' || u.kind === 'destroyer') && u.order.type === 'move',
          ).length,
    );
  await expect.poll(moving, { timeout: 10_000 }).toBe(3);
  expect(errors).toEqual([]);
});

test('a battle runs to an ending screen', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/');
  await page.click('#start-btn');
  await page.evaluate(() => (window as unknown as { ashen: Hook }).ashen.advance(400));
  await expect(page.locator('#end')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#end-title')).not.toBeEmpty();
  await page.click('#again-btn');
  await expect(page.locator('#hud')).toBeVisible();
  expect(errors).toEqual([]);
});
