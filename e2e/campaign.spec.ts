import { expect, test, type Page } from '@playwright/test';
import { timeCompressionButtons } from './freeBattle';
import { CAMPAIGN_BATTLE_TIMEOUT, CAMPAIGN_TEST_TIMEOUT, UI_EXPECT_TIMEOUT } from './timeouts';

/** The credits the hub shows, as a number. */
const credits = async (page: Page): Promise<number> =>
  Number((await page.getByLabel('Credits', { exact: true }).textContent())?.replace(/\D/g, ''));

/**
 * Fights the battle on screen as a missile frigate's captain who closes in, fires freely and
 * launches every missile, at the highest time compression, until it ends. Hits and launches drop
 * time compression back to 1×, so it is raised again until the result shows.
 */
const fightToTheEnd = async (page: Page) => {
  await page.getByRole('tab', { name: 'Weapons', exact: true }).click();
  await page.getByRole('button', { name: 'Fire freely' }).click();
  await page.getByRole('tab', { name: 'Navigation', exact: true }).click();
  await page.getByLabel('Range km').fill('2000');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('tab', { name: 'Weapons', exact: true }).click();
  await page.getByLabel('Missiles', { exact: true }).fill('12');
  await page.getByRole('button', { name: 'Launch', exact: true }).click();
  const result = page.getByRole('dialog', { name: 'Battle result' });
  await expect(async () => {
    if (!(await result.isVisible())) {
      try {
        await timeCompressionButtons(page).last().click({ timeout: UI_EXPECT_TIMEOUT });
      } catch (error) {
        // The result may open after the visibility check and block this click behind its modal.
        // Only accept that completed battle; other click failures still fail the probe.
        if (!(await result.isVisible())) throw error;
      }
    }
    // A short probe lets us restore time compression promptly after hits and launches.
    // The enclosing retry has the generous battle-completion deadline.
    await expect(result).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: CAMPAIGN_BATTLE_TIMEOUT });
  return result;
};

test('a new campaign builds its first ship, fights tier 1 and is paid for the win', async ({
  page,
}) => {
  test.setTimeout(CAMPAIGN_TEST_TIMEOUT);
  // Exercise the win/reward workflow with a reproducible new campaign. Random draws can
  // spend every missile without a hit and turn this UI check into hours of simulated pursuit.
  // Stub only the seed source; opponent selection, combat and payment still run normally.
  await page.goto('/');
  // Test mode for its faster time compression; the campaign plays the same.
  await page.getByRole('checkbox', { name: 'Test mode' }).check();
  await page.evaluate(() => {
    const random = Math.random;
    Math.random = () => {
      Math.random = random;
      // Campaign seed 1: a Jackal on an opening pass. It has neither point defence nor
      // anti-missile missiles, so the Quiver's salvo decides the battle within about an hour of
      // battle time whether the orders below land at once or minutes in. A Corsair, with point
      // defence, wins or loses by when they land, which a slow runner changes.
      return 1 / 2 ** 32;
    };
  });
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Campaign' })).toBeVisible();
  await expect(page.getByLabel('Credits', { exact: true })).toHaveText('10,500,000 cr');
  await expect(page.getByRole('region', { name: 'Hangar' })).toContainText('No ships yet');
  await expect(page.getByRole('button', { name: 'Fight tier 1' })).toBeDisabled();
  // A cruiser and a battleship are offered to work up to, beyond the starting credits.
  await expect(page.getByRole('button', { name: 'Build Bastion' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Build Rampart' })).toBeDisabled();

  await page.getByRole('button', { name: 'Build Quiver' }).click();
  const afterBuilding = await credits(page);
  expect(afterBuilding).toBeLessThan(10_500_000);
  await expect(page.getByRole('region', { name: 'Hangar' })).toContainText('Ship 1');
  // Too little is left for a second frigate.
  await expect(page.getByRole('button', { name: 'Build Lance' })).toBeDisabled();

  await page.getByRole('button', { name: 'Fight tier 1' }).click();
  // The starter designs carry no intelligence components: the report says the ship goes in blind.
  await expect(page.getByRole('region', { name: 'Intelligence report' })).toContainText(
    'you go in blind',
  );
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await expect(page.getByLabel('Own ship', { exact: true })).toContainText('Ship 1 · Quiver');
  await page.getByRole('tab', { name: 'Enemy', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Enemy design' })).toContainText('Jackal class');
  const result = await fightToTheEnd(page);
  await expect(result.getByRole('heading')).toHaveText('Ship 1 wins');

  await result.getByRole('button', { name: 'Back to campaign' }).click();
  await expect(page.getByRole('status')).toHaveText('Won: paid 3,000,000 cr.');
  expect(await credits(page)).toBe(afterBuilding + 3_000_000);
  await expect(page.getByText('1 battle fought')).toBeVisible();

  // The missiles it launched are paid for to restock it.
  const condition = page.getByLabel('Ship 1 condition');
  await expect(condition).toContainText('restocking');
  const beforeRestock = await credits(page);
  await page.getByRole('button', { name: 'Restock Ship 1' }).click();
  await expect(condition).toContainText('full');
  expect(await credits(page)).toBeLessThan(beforeRestock);
});

test('the top tier sends a battleship under a high skill captain against the ship chosen', async ({
  page,
}) => {
  await page.goto('/');
  // Test mode shows the enemy's design in battle; the campaign plays the same.
  await page.getByRole('checkbox', { name: 'Test mode' }).check();
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Fight tier \d+$/ })).toHaveCount(4);
  await page.getByRole('button', { name: 'Build Lance' }).click();
  await page.getByRole('button', { name: 'Fight tier 4' }).click();
  await expect(page.getByRole('heading', { name: 'Tier 4 battle' })).toBeVisible();
  await expect(
    page.getByText(/built on up to 78,000,000 cr, with a high skill captain/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.getByRole('tab', { name: 'Enemy', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Enemy design' })).toContainText(
    /(Sovereign|Leviathan|Juggernaut) class/,
  );
});

test('a forfeited ship leaves the hangar, and with nothing left to afford the campaign is over', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('button', { name: 'Build Lance' }).click();
  const left = await credits(page);
  await page.getByRole('button', { name: 'Fight tier 1' }).click();
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.getByRole('button', { name: 'End battle' }).click();
  await page.getByRole('button', { name: 'Forfeit' }).click();
  await page.getByRole('button', { name: 'Back to campaign' }).click();

  await expect(page.getByRole('status')).toHaveText('Lost, and Ship 1 with it: no pay.');
  expect(await credits(page)).toBe(left);
  await expect(page.getByRole('region', { name: 'Hangar' })).toContainText('No ships yet');
  await expect(page.getByRole('alert')).toContainText('Campaign over');
  await expect(page.getByRole('button', { name: 'Fight tier 1' })).toBeDisabled();

  await page.getByRole('button', { name: 'New campaign' }).click();
  await expect(page.getByLabel('Credits', { exact: true })).toHaveText('10,500,000 cr');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a campaign saved to a file loads again after the page is reloaded, and carries on', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('button', { name: 'Build Sling' }).click();
  const saved = await credits(page);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save campaign' }).click();
  const file = await (await download).path();
  await expect(page.getByRole('status')).toHaveText('Campaign saved.');

  // Nothing is kept by the page itself: after a reload the campaign is only in the file.
  await page.reload();
  await page.getByLabel('Load campaign').setInputFiles(file);
  await expect(page.getByRole('status')).toHaveText('Campaign loaded.');
  expect(await credits(page)).toBe(saved);
  await expect(page.getByRole('region', { name: 'Hangar' })).toContainText('Ship 1');
  await expect(page.getByRole('region', { name: 'Hangar' })).toContainText('Sling');

  // And it carries on: the ship goes into its next battle.
  await page.getByRole('button', { name: 'Fight tier 1' }).click();
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await expect(page.getByLabel('Own ship', { exact: true })).toContainText('Ship 1 · Sling');

  // A file that is not a campaign is refused on the main menu.
  await page.reload();
  await page.getByLabel('Load campaign').setInputFiles({
    name: 'notes.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"hello": "world"}'),
  });
  await expect(page.getByRole('status')).toHaveText('This is not a campaign file.');
});
