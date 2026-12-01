import { expect, test } from '@playwright/test';
import { TEST_LASER, testDesign, withSection } from '../src/sim/testing';
import { startFreeBattle } from './freeBattle';

test('a laser holds, fires and charges its shot through the battle controls', async ({ page }) => {
  test.setTimeout(90_000);
  // Long reach lets the player test firing immediately in the ordinary opening scenario.
  const design = withSection(testDesign({ id: 'shot-review', name: 'Shot review' }), 'forward', {
    mounts: [{ ...TEST_LASER, wavelength: 25e-9 }],
  });
  await page.addInitScript((saved) => {
    localStorage.setItem('space-battle.designs', JSON.stringify([saved]));
  }, design);
  await startFreeBattle(page, {
    blue: { design: 'Shot review', commander: 'Player' },
    red: { commander: 'Computer' },
  });
  await page.getByRole('tab', { name: 'Weapons', exact: true }).click();
  const laser = page.getByRole('list', { name: 'Weapon ranges' }).getByRole('listitem');
  const shots = page.getByLabel('Shots', { exact: true });
  // The ship arrives with its shot charged.
  await expect(laser).toContainText('Shot ready');
  await expect(shots).toContainText('1 of 1 shot ready');

  // Held, the shot stays ready while the ship fires freely with the enemy in range.
  const hold = page.getByRole('button', { name: 'Hold shots', exact: true });
  await hold.click();
  await page.getByRole('button', { name: 'Fire freely', exact: true }).click();
  await expect(laser).toContainText('In range');
  await expect(laser).toContainText('Shot held by order · Shot ready');
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1_000);
  await expect(laser).toContainText('Shot held by order · Shot ready');

  // Released, it fires: the battle story tells of the shot, and it is spent in ten seconds.
  await hold.click();
  await expect(laser).toContainText('Firing in last step');
  await expect(page.getByRole('log', { name: 'Battle narration' })).toContainText(
    /Our laser fires its shot: 1,440 GJ from/,
  );
  // Real time for the shot is 10 s; leave 3× headroom for software-rendered CI contention.
  await expect(laser).toContainText(/Charging shot · \d+% charged/, { timeout: 30_000 });
  await expect(shots).toContainText(/0 of 1 shot ready · next ready in \d+ min \d+ s/);

  // It goes on charging while the ship holds fire.
  await page.getByRole('button', { name: 'Hold fire', exact: true }).click();
  await expect(laser).toContainText(/Charging shot · \d+% charged/);
});
