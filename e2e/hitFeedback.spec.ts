import { expect, test } from '@playwright/test';

/** What the page keeps between steps: the battle and the own ship's half of the view. */
interface HitHarness {
  /** Steps the battle until a slug strikes blue, the own ship; false if none came. */
  untilStruck(): boolean;
  /** Draws a frame, and how many pixels of the own ship's half changed since the last one. */
  draw(): number;
}

test('a slug striking the own ship throws sparks and jolts the camera, unless motion is reduced', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.evaluate(async () => {
    const battlePath = '/src/sim/battle.ts';
    const testingPath = '/src/sim/testing.ts';
    const viewPath = '/src/ui/instrumentView.ts';
    const { createBattle } = (await import(battlePath)) as typeof import('../src/sim/battle');
    const { duelSetup, gunnedTestDesign, testDesign } = (await import(
      testingPath
    )) as typeof import('../src/sim/testing');
    const { createInstrumentView } = (await import(
      viewPath
    )) as typeof import('../src/ui/instrumentView');
    // Red's gun fires slugs at blue, whose view this is.
    const battle = createBattle(duelSetup(testDesign(), gunnedTestDesign(20), 1_000e3));
    battle.giveOrder('red', {
      type: 'weapons',
      target: 'blue',
      mode: 'fire-freely',
      longRangeSlugs: true,
    });
    const view = createInstrumentView(battle.sides);
    view.element.style.cssText = 'position:fixed;inset:0;width:800px;height:900px';
    document.getElementById('app')?.replaceChildren(view.element);
    // Let the view take its size before the clock stops.
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Hit spots flicker at random; held steady, only the effects under test change a frame. This
    // value also gives every spark the same 1.2 s life, so they are still bright when compared.
    Math.random = () => 0.75;
    let previous: Uint8Array | null = null;
    const harness: HitHarness = {
      untilStruck: () => {
        for (let t = 0; t < 300; t += 0.1) {
          const events = battle.step();
          if (events.some((e) => e.type === 'impact' && e.target === 'blue')) return true;
        }
        return false;
      },
      draw: () => {
        view.update(battle.observe('blue'));
        view.render();
        const canvas = view.element.querySelector('canvas');
        const gl = canvas?.getContext('webgl2');
        if (!canvas || !gl) throw new Error('Missing instrument renderer');
        const rows = Math.floor(canvas.height / 2);
        const pixels = new Uint8Array(canvas.width * rows * 4);
        gl.readPixels(
          0,
          canvas.height - rows,
          canvas.width,
          rows,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          pixels,
        );
        let changed = 0;
        if (previous)
          for (let i = 0; i < pixels.length; i += 4) {
            const was = previous;
            const d =
              Math.abs((pixels[i] ?? 0) - (was[i] ?? 0)) +
              Math.abs((pixels[i + 1] ?? 0) - (was[i + 1] ?? 0)) +
              Math.abs((pixels[i + 2] ?? 0) - (was[i + 2] ?? 0));
            if (d > 24) changed++;
          }
        previous = pixels;
        return changed;
      },
    };
    (window as unknown as { hit: HitHarness }).hit = harness;
  });
  // Effects run on real time; from here the test stops that clock and moves it by hand.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  const hit = {
    untilStruck: () =>
      page.evaluate(() => (window as unknown as { hit: HitHarness }).hit.untilStruck()),
    draw: () => page.evaluate(() => (window as unknown as { hit: HitHarness }).hit.draw()),
  };
  /** Frames over the second and a half after a strike: what changes between pairs of them. */
  const afterStrike = async () => {
    await hit.draw();
    await page.clock.runFor(40);
    await hit.draw();
    await page.clock.runFor(40);
    const jolting = await hit.draw();
    // The jolt has settled and the damage flash faded; the sparks are still flying.
    await page.clock.runFor(700);
    await hit.draw();
    await page.clock.runFor(40);
    const sparking = await hit.draw();
    // Everything has settled.
    await page.clock.runFor(1_000);
    await hit.draw();
    await page.clock.runFor(40);
    const settled = await hit.draw();
    return { jolting, sparking, settled };
  };

  expect(await hit.untilStruck()).toBe(true);
  const jolted = await afterStrike();
  expect(jolted.sparking).toBeGreaterThan(0);
  expect(jolted.jolting).toBeGreaterThan(10 * jolted.sparking);
  expect(jolted.settled).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await hit.untilStruck()).toBe(true);
  const still = await afterStrike();
  expect(still.sparking).toBeGreaterThan(0);
  expect(still.jolting).toBeLessThan(jolted.jolting / 5);
  expect(still.settled).toBe(0);
  expect(errors).toEqual([]);
});
