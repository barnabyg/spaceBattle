import {
  designComponentsOfType,
  missileRole,
  type Design,
  type HullSize,
  type MissileRole,
} from '../sim/design';

/** A defence beyond armour: something that stops or blunts an attack before it does its harm. */
export type Defence = 'point defence' | 'shield' | 'anti-missile missiles';

/** What a design is armed with: its weapons that fire at ships, by kind, and its defences. */
export interface Armament {
  /** Ranged weapons: lasers, neutral particle beams and launchers with anti-ship missiles. */
  readonly ranged: number;
  /** Close-in weapons: charged particle beams and kinetic guns. */
  readonly closeIn: number;
  /** The kinds of defence it carries, each with what it needs to work. */
  readonly defences: readonly Defence[];
}

/** What a design is armed with. Weapons count by mount; a weapon without its ammunition does not. */
export const armamentOf = (design: Design): Armament => {
  const count = (type: Parameters<typeof designComponentsOfType>[1]) =>
    designComponentsOfType(design, type).length;
  const magazines = designComponentsOfType(design, 'magazine');
  const carries = (role: MissileRole) =>
    magazines.some((m) => m.missile !== null && m.missiles > 0 && missileRole(m.missile) === role);
  const launchers = count('launcher');
  const defences: Defence[] = [];
  if (count('point-defence') > 0 && magazines.some((m) => m.rounds > 0)) {
    defences.push('point defence');
  }
  if (count('magnetic-shield') + count('coolant-shield') > 0) defences.push('shield');
  if (launchers > 0 && carries('anti-missile')) defences.push('anti-missile missiles');
  return {
    ranged:
      count('laser') + count('neutral-particle-beam') + (carries('anti-ship') ? launchers : 0),
    closeIn:
      count('charged-particle-beam') +
      (magazines.some((m) => m.slugs > 0) ? count('kinetic-gun') : 0),
    defences,
  };
};

/** The weapons a hull size's stock designs carry, as ranged and close-in counts, either way round. */
const STANDARD_WEAPONS: Readonly<Record<HullSize, readonly (readonly [number, number])[]>> = {
  frigate: [[1, 1]],
  cruiser: [
    [2, 1],
    [1, 2],
  ],
  battleship: [[2, 2]],
};

/** The standard armament of a hull size, in words. */
export const STANDARD_ARMAMENT: Readonly<Record<HullSize, string>> = {
  frigate: 'one ranged weapon and one close-in weapon',
  cruiser: 'two ranged weapons and one close-in weapon, or one ranged and two close-in',
  battleship: 'two ranged weapons and two close-in weapons',
};

/**
 * Where a design departs from the standard the game's own designs keep to: a frigate carries one
 * ranged and one close-in weapon, a cruiser two of one kind and one of the other, a battleship two
 * of each, and every one at least one defence. Empty when it keeps to it. The shipyard does not
 * hold the player's designs to this.
 */
export const armamentDepartures = (design: Design): readonly string[] => {
  const { ranged, closeIn, defences } = armamentOf(design);
  const departures: string[] = [];
  if (!STANDARD_WEAPONS[design.hullSize].some(([r, c]) => r === ranged && c === closeIn)) {
    departures.push(
      `A ${design.hullSize} carries ${STANDARD_ARMAMENT[design.hullSize]}; this has ${String(ranged)} ranged and ${String(closeIn)} close-in.`,
    );
  }
  if (defences.length === 0) {
    departures.push('It needs point defence, a shield or anti-missile missiles.');
  }
  return departures;
};
