import { describe, expect, it } from 'vitest';
import type { Design } from '../sim/design';
import {
  antiMissileTestDesign,
  armedTestDesign,
  defendedTestDesign,
  gunnedTestDesign,
  launchingTestDesign,
  TEST_CHARGED_BEAM,
  TEST_COOLANT_SHIELD,
  TEST_KINETIC_GUN,
  TEST_LASER,
  TEST_NEUTRAL_BEAM,
  testDesign,
  testMagazine,
  withForwardWeapon,
  withSection,
} from '../sim/testing';
import { armamentDepartures, armamentOf } from './armament';

/** The test design with mounts and components of its forward section replaced. */
const fitted = (
  mounts: Design['sections'][number]['mounts'],
  components: Design['sections'][number]['components'] = [],
  overrides: Partial<Design> = {},
): Design => withSection(testDesign(overrides), 'forward', { mounts, components });

describe('armament', () => {
  it('counts lasers, neutral particle beams and launchers with anti-ship missiles as ranged', () => {
    expect(armamentOf(armedTestDesign())).toMatchObject({ ranged: 1, closeIn: 0 });
    expect(armamentOf(withForwardWeapon(TEST_NEUTRAL_BEAM))).toMatchObject({
      ranged: 1,
      closeIn: 0,
    });
    expect(armamentOf(launchingTestDesign(4, { launchers: 2 }))).toMatchObject({
      ranged: 2,
      closeIn: 0,
      defences: [],
    });
  });

  it('counts charged particle beams and kinetic guns as close-in', () => {
    expect(armamentOf(withForwardWeapon(TEST_CHARGED_BEAM))).toMatchObject({
      ranged: 0,
      closeIn: 1,
    });
    expect(armamentOf(gunnedTestDesign(10))).toMatchObject({ ranged: 0, closeIn: 1 });
  });

  it('counts a launcher with only anti-missile missiles as a defence, not a weapon', () => {
    expect(armamentOf(antiMissileTestDesign())).toEqual({
      ranged: 0,
      closeIn: 0,
      defences: ['anti-missile missiles'],
    });
    // With anti-ship missiles beside them, the launcher is both.
    expect(armamentOf(antiMissileTestDesign({ missiles: 4 }))).toEqual({
      ranged: 1,
      closeIn: 0,
      defences: ['anti-missile missiles'],
    });
  });

  it('counts point defence and shields as defences, not weapons', () => {
    expect(armamentOf(defendedTestDesign({ mounts: 2 }))).toEqual({
      ranged: 0,
      closeIn: 0,
      defences: ['point defence'],
    });
    expect(armamentOf(fitted([], [TEST_COOLANT_SHIELD])).defences).toEqual(['shield']);
    expect(armamentOf(testDesign()).defences).toEqual([]);
  });

  it('holds a frigate to one ranged and one close-in weapon, and any hull to a defence', () => {
    const frigate = fitted([TEST_LASER, TEST_KINETIC_GUN], [testMagazine(10), TEST_COOLANT_SHIELD]);
    expect(armamentDepartures(frigate)).toEqual([]);
    expect(armamentDepartures(armedTestDesign())).toEqual([
      'A frigate carries one ranged weapon and one close-in weapon; this has 1 ranged and 0 close-in.',
      'It needs point defence, a shield or anti-missile missiles.',
    ]);
  });

  it('holds a cruiser to two of one kind and one of the other, and a battleship to two of each', () => {
    const shielded = [testMagazine(10), TEST_COOLANT_SHIELD];
    const twoAndOne = [TEST_LASER, TEST_LASER, TEST_KINETIC_GUN];
    const oneAndTwo = [TEST_LASER, TEST_KINETIC_GUN, TEST_KINETIC_GUN];
    const twoAndTwo = [...twoAndOne, TEST_KINETIC_GUN];
    const departures = (mounts: typeof twoAndOne, hullSize: Design['hullSize']) =>
      armamentDepartures(fitted(mounts, shielded, { hullSize }));
    expect(departures(twoAndOne, 'cruiser')).toEqual([]);
    expect(departures(oneAndTwo, 'cruiser')).toEqual([]);
    expect(departures(twoAndTwo, 'cruiser')).toHaveLength(1);
    expect(departures(twoAndTwo, 'battleship')).toEqual([]);
    expect(departures(twoAndOne, 'battleship')).toEqual([
      'A battleship carries two ranged weapons and two close-in weapons; this has 2 ranged and 1 close-in.',
    ]);
  });
});
