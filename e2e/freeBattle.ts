import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

/** The archetype designs' data files (see `ARCHETYPE_DESIGNS`), read as the browser will. */
const ARCHETYPES = new URL('../src/data/archetypes/', import.meta.url);
const archetypes = readdirSync(ARCHETYPES).map(
  (file) =>
    JSON.parse(readFileSync(new URL(file, ARCHETYPES), 'utf8')) as { id: string; name: string },
);

/** One side's choices on the free battle setup screen; anything left out keeps its default. */
export interface SideChoice {
  readonly design?: string;
  readonly commander?: 'Player' | 'Computer';
}

/** Picks a side's design and commander on the setup screen. */
export const chooseSide = async (page: Page, side: 'Blue' | 'Red', choice: SideChoice) => {
  const region = page.getByRole('region', { name: `${side} side` });
  if (choice.design) await region.getByLabel('Design').selectOption({ label: choice.design });
  if (choice.commander) {
    await region.getByLabel('Commander').selectOption({ label: choice.commander });
  }
};

/**
 * Offers the archetype designs, ships that each fight one way only, in setup beside the hand-made
 * ones, as if saved from the shipyard: each is named after its hand-made namesake, as in
 * "Lance archetype". Call it before the page loads.
 */
export const offerArchetypes = (page: Page) =>
  page.addInitScript(
    (saved) => {
      localStorage.setItem('space-battle.designs', JSON.stringify(saved));
    },
    archetypes.map((design) => ({
      ...design,
      id: `archetype-${design.id}`,
      name: `${design.name} archetype`,
    })),
  );

/** The battle screen's time compression buttons, slowest first. */
export const timeCompressionButtons = (page: Page) =>
  page.getByRole('group', { name: 'Time compression' }).getByRole('button');

/** The battle screen's button for a time compression, such as `1000×`. */
export const timeCompressionButton = (page: Page, compression: string) =>
  page
    .getByRole('group', { name: 'Time compression' })
    .getByRole('button', { name: compression, exact: true });

/** The pressed time compression button: the current time compression, kept while paused. */
export const selectedTimeCompression = (page: Page) =>
  page.getByRole('group', { name: 'Time compression' }).getByRole('button', { pressed: true });

/**
 * Goes from the main menu through free battle setup into a battle, by default Blue's Lance
 * (player) against Red's Bastion (computer), and waits for the battle screen.
 */
export const startFreeBattle = async (
  page: Page,
  choices: { readonly blue?: SideChoice; readonly red?: SideChoice } = {},
) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Free battle' }).click();
  await chooseSide(page, 'Blue', choices.blue ?? {});
  await chooseSide(page, 'Red', choices.red ?? {});
  await page.getByRole('button', { name: 'Start battle' }).click();
  await expect(page.getByRole('region', { name: 'Tactical map' }).locator('canvas')).toBeVisible();
};
