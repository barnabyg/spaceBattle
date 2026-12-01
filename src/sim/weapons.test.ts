import { describe, expect, it } from 'vitest';
import { handMadeDesign } from '../data/designs';
import { createBattle, type Battle, type BattleEvent, type OwnShipObservation } from './battle';
import { designComponent, designComponentsOfType, type Design, type SectionKind } from './design';
import {
  CUTOFF_TEMPERATURE,
  DAMAGE_TEMPERATURE,
  OVERHEAT_TEMPERATURE,
  radiativeLimit,
} from './heat';
import { fromAxisAngle, multiply } from './quaternion';
import {
  armedTestDesign,
  duelSetup,
  FACING_BLUE,
  TEST_CHARGED_BEAM,
  TEST_LASER,
  testDesign,
  withComponent,
  withForwardWeapon,
  withSection,
} from './testing';
import { vec3 } from './vector';
import { SHOT_BURN_TIME, SHOT_DISPERSION, shotPower, SPEED_OF_LIGHT } from './beams';

const KM = 1000;
const DEGREE = Math.PI / 180;

const fireAtRed = (battle: Battle) => {
  battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
};

const own = (battle: Battle, side: string): OwnShipObservation => battle.observe(side).ownShip;

const section = (ship: OwnShipObservation, kind: SectionKind) => {
  const found = ship.sections.find((s) => s.kind === kind);
  if (!found) throw new Error(`No ${kind} section`);
  return found;
};

const hitsOn = (events: readonly BattleEvent[], target: string) =>
  events.flatMap((e) => (e.type === 'hit' && e.target === target ? [e] : []));

/** A target with thick ablative armour on its nose, so a test never burns through it. */
const armouredTarget = (): Design =>
  withSection(testDesign(), 'forward', { armour: { type: 'ablative', thickness: 0.5 } });

describe('lasers', () => {
  it('spreads the beam by diffraction, so intensity on target falls with range', () => {
    const fire = (range: number) => {
      const battle = createBattle(duelSetup(armedTestDesign(), armouredTarget(), range));
      fireAtRed(battle);
      // Long enough for the whole of the shot it arrived with to land.
      battle.advance(30);
      const hit = own(battle, 'blue').weapons.lastHit;
      const armour = section(own(battle, 'red'), 'forward').armour;
      return { hit, worn: armour.thickness - armour.remaining };
    };
    // A shot lands far above what the ablative nose sheds by glowing, and burns it. Both ranges
    // are beyond where its spot is at its narrowest.
    const near = fire(60_000 * KM);
    const far = fire(120_000 * KM);
    for (const [range, { hit }] of [
      [60_000 * KM, near],
      [120_000 * KM, far],
    ] as const) {
      // Airy disc: r = 1.22 λR/D, over `SHOT_DISPERSION` times its area for a shot; intensity
      // P/(πr²) at the shot's power.
      const radius =
        (Math.sqrt(SHOT_DISPERSION) * 1.22 * TEST_LASER.wavelength * range) / TEST_LASER.aperture;
      expect(hit?.range).toBeCloseTo(range, -3);
      expect(hit?.spotRadius).toBeCloseTo(radius, 6);
      expect(hit?.intensity).toBeCloseTo(shotPower(TEST_LASER) / (Math.PI * radius ** 2), -2);
    }
    const nearIntensity = near.hit?.intensity ?? 0;
    const farIntensity = far.hit?.intensity ?? 1;
    expect(nearIntensity / farIntensity).toBeCloseTo(4, 6);
    // Damage per area follows what the armour cannot shed by glowing: the excess intensity.
    const limit = radiativeLimit('ablative');
    expect(near.worn / far.worn).toBeCloseTo((nearIntensity - limit) / (farIntensity - limit), 1);
  });

  it('reaches its target at light speed', () => {
    const range = 120_000 * KM;
    const battle = createBattle(duelSetup(armedTestDesign(), armouredTarget(), range));
    fireAtRed(battle);
    let hit: BattleEvent | undefined;
    while (!hit) hit = hitsOn(battle.step(), 'red')[0];
    expect(battle.time).toBeGreaterThanOrEqual(range / SPEED_OF_LIGHT);
    expect(battle.time).toBeLessThan(range / SPEED_OF_LIGHT + 0.1 + 1e-9);
  });

  it('holds fire beyond its effective range, or when ordered to', () => {
    const outOfRange = createBattle(duelSetup(armedTestDesign(), testDesign(), 200_000 * KM));
    fireAtRed(outOfRange);
    expect(outOfRange.advance(5)).toEqual([]);
    const laser = own(outOfRange, 'blue').weapons.lasers[0];
    expect(laser?.effectiveRange).toBeLessThan(200_000 * KM);
    expect(laser?.firing).toBe(false);
    expect(own(outOfRange, 'blue').power.systems.weapons.demand).toBe(0);

    const holding = createBattle(duelSetup(armedTestDesign(), testDesign(), 30_000 * KM));
    holding.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
    expect(holding.advance(5)).toEqual([]);
    expect(own(holding, 'blue').energyLedger.beamEmitted).toBe(0);
  });

  it('looses its shot at the power that empties it in the burn time', () => {
    const battle = createBattle(duelSetup(armedTestDesign(), armouredTarget(), 30_000 * KM));
    fireAtRed(battle);
    battle.advance(1);
    const blue = own(battle, 'blue');
    const { delivered, beamEmitted } = blue.energyLedger;
    expect(blue.weapons.lasers[0]?.beamPower).toBeCloseTo(shotPower(TEST_LASER), -3);
    expect(beamEmitted).toBeCloseTo(shotPower(TEST_LASER) * 1, -6);
    // The shot was charged before the battle; it draws nothing while it leaves.
    expect(delivered.weapons).toBe(0);
    // What landed on red is at most what blue sent out.
    const red = own(battle, 'red');
    expect(red.energyLedger.hitEnergy).toBeGreaterThan(0);
    expect(red.energyLedger.hitEnergy).toBeLessThanOrEqual(beamEmitted);
  });

  it('charges more slowly as the ship overheats', () => {
    const hot = withComponent(armedTestDesign(), 'radiator', { retractedArea: 100 });
    const battle = createBattle(duelSetup(hot, armouredTarget(), 30_000 * KM));
    fireAtRed(battle);
    // Its shot spent, charging the next heats it faster than its small radiator sheds.
    battle.advance(SHOT_BURN_TIME + 1);
    while (own(battle, 'blue').heat.temperature < (OVERHEAT_TEMPERATURE + CUTOFF_TEMPERATURE) / 2) {
      if (battle.outcome || battle.time > 3_600) throw new Error('Never overheated');
      battle.advance(1);
    }
    const limitBefore = own(battle, 'blue').heat.thermalLimit;
    battle.step();
    const blue = own(battle, 'blue');
    const rated = TEST_LASER.beamPower / TEST_LASER.efficiency;
    const { demand } = blue.power.systems.weapons;
    expect(limitBefore).toBeLessThan(1);
    expect(demand).toBeGreaterThan(0);
    expect(demand).toBeCloseTo(rated * limitBefore, -3);
    expect(blue.weapons.lasers[0]?.shot?.ready).toBe(false);
  });

  it('takes weapons orders while the battle is not advancing, but not at its own ship', () => {
    const battle = createBattle(duelSetup(armedTestDesign(), testDesign(), 30_000 * KM));
    fireAtRed(battle);
    expect(own(battle, 'blue').weapons).toMatchObject({ target: 'red', mode: 'fire-freely' });
    expect(() => {
      battle.giveOrder('blue', { type: 'weapons', target: 'blue', mode: 'fire-freely' });
    }).toThrow();
    expect(() => {
      battle.giveOrder('blue', { type: 'weapons', target: 'green', mode: 'fire-freely' });
    }).toThrow();
  });
});

/** Far enough off that a shot lands without burning through a stock design's armour. */
const FAR = 100_000 * KM;

describe('hits', () => {
  it.each([
    ['lance', false],
    ['lance', true],
    ['bastion', false],
    ['bastion', true],
  ] as const)(
    'lands nose-on shots on the forward section or its mounts (%s, radiators deployed: %s)',
    (id, deployed) => {
      const tilts = [
        [vec3(0, 0, 1), 0],
        [vec3(0, 0, 1), 8 * DEGREE],
        [vec3(0, 0, 1), -8 * DEGREE],
        [vec3(0, 1, 0), 8 * DEGREE],
        [vec3(0, 1, 0), -8 * DEGREE],
        [vec3(1, 0, 0), 30 * DEGREE],
      ] as const;
      for (const [axis, angle] of tilts) {
        const orientation = multiply(FACING_BLUE, fromAxisAngle(axis, angle));
        const battle = createBattle(
          duelSetup(armedTestDesign(), handMadeDesign(id), FAR, orientation),
        );
        battle.giveOrder('red', { type: 'radiators', deployed });
        battle.advance(5);
        fireAtRed(battle);
        const hits = hitsOn(battle.advance(16), 'red');
        expect(hits.length).toBeGreaterThan(0);
        for (const hit of hits) expect(hit.section).toBe('forward');
      }
    },
  );

  it('lands broadside shots on the middle section or its mounts', () => {
    const broadside = multiply(FACING_BLUE, fromAxisAngle(vec3(0, 0, 1), Math.PI / 2));
    const battle = createBattle(
      duelSetup(armedTestDesign(), handMadeDesign('bastion'), FAR, broadside),
    );
    fireAtRed(battle);
    const hits = hitsOn(battle.advance(16), 'red');
    expect(hits.map((h) => h.section)).toEqual(['middle']);
  });

  it('resists lasers better with ablative armour than with heavy armour of the same mass', () => {
    // Thin enough that one shot burns through either.
    const heavyThickness = 0.004;
    const timeToBreach = (armour: Design['sections'][number]['armour']) => {
      const target = withSection(testDesign(), 'forward', { armour });
      const battle = createBattle(duelSetup(armedTestDesign(), target, 30_000 * KM));
      fireAtRed(battle);
      while (battle.time < 3_600) {
        const events = battle.step();
        if (events.some((e) => e.type === 'armour-breached' && e.side === 'red')) {
          return { time: battle.time, mass: own(battle, 'red').mass };
        }
      }
      throw new Error('Never breached');
    };
    const heavy = timeToBreach({ type: 'heavy', thickness: heavyThickness });
    // Same mass per area: ablative armour is less dense, so it is thicker.
    const ablative = timeToBreach({
      type: 'ablative',
      thickness: (heavyThickness * 7_800) / 1_800,
    });
    expect(ablative.mass).toBeCloseTo(heavy.mass, 0);
    expect(ablative.time).toBeGreaterThan(3 * heavy.time);
  });

  it('breaks through armour, then into structure and components, until the section fails', () => {
    const target = withSection(testDesign(), 'forward', {
      armour: { type: 'ablative', thickness: 0.01 },
      components: [
        { type: 'capacitor', mass: 5e3, capacity: 1e9, maxCharge: 1e8, maxDischarge: 1e9 },
      ],
    });
    const battle = createBattle(duelSetup(armedTestDesign(), target, 20_000 * KM));
    fireAtRed(battle);
    const events: BattleEvent[] = [];
    while (!events.some((e) => e.type === 'structural-failure') && battle.time < 3_600) {
      events.push(...battle.advance(1));
    }
    const failed = events.findIndex((e) => e.type === 'structural-failure');
    const types = events
      .slice(0, failed + 1)
      .filter((e) => e.type !== 'hit' && e.type !== 'shot')
      .map((e) => e.type);
    expect(types).toEqual(['armour-breached', 'component-lost', 'structural-failure']);
    const forward = section(own(battle, 'red'), 'forward');
    expect(forward.structure).toBe(0);
    expect(forward.components[0]?.integrity).toBe(0);
    // With the forward section gone, the line of fire reaches the middle section.
    const next = hitsOn([...events.slice(failed + 1), ...battle.advance(1)], 'red');
    expect(next[0]?.section).toBe('middle');
  });
});

describe('integrity', () => {
  it("scales a drive's thrust with its units' integrity until every one is lost", () => {
    // Red flies away from blue, so blue's steady beam lands on its unarmoured engine section.
    const battle = createBattle(
      duelSetup(
        withForwardWeapon(TEST_CHARGED_BEAM),
        testDesign(),
        5_000 * KM,
        fromAxisAngle(vec3(0, 0, 1), 0),
      ),
    );
    const { thrust } = designComponent(testDesign(), 'drive');
    battle.giveOrder('red', { type: 'burn', throttle: 1, duration: 3_600 });
    fireAtRed(battle);
    const seen: number[] = [];
    for (let i = 0; i < 100; i++) {
      battle.advance(16);
      const red = own(battle, 'red');
      // Its two drive units share the thrust equally.
      const units = section(red, 'engine').components.filter((c) => c.type === 'drive');
      expect(units).toHaveLength(2);
      const integrity = units.reduce((total, unit) => total + unit.integrity, 0) / units.length;
      seen.push(integrity);
      if (integrity === 0) break;
      expect(red.thrust / thrust).toBeCloseTo(integrity, 2);
    }
    expect(seen.some((x) => x > 0.2 && x < 0.9)).toBe(true);
    expect(seen.at(-1)).toBe(0);
    // With no working drive the ship is disabled and the battle is over.
    expect(battle.outcome?.sides[1]?.loss).toEqual({
      result: 'disabled',
      cause: 'no-working-drive',
    });
  });

  it("scales a radiator's area with its integrity", () => {
    // Red's +y side, where its radiator is folded, faces blue's steady beam.
    const battle = createBattle(
      duelSetup(
        withForwardWeapon(TEST_CHARGED_BEAM),
        testDesign(),
        5_000 * KM,
        fromAxisAngle(vec3(0, 0, 1), Math.PI / 2),
      ),
    );
    const retractedArea = designComponentsOfType(testDesign(), 'radiator')[0]?.retractedArea ?? 0;
    fireAtRed(battle);
    const seen: number[] = [];
    for (let i = 0; i < 1000; i++) {
      battle.step();
      const red = own(battle, 'red');
      const radiator = section(red, 'middle').mounts[0];
      const integrity = radiator?.integrity ?? 0;
      seen.push(integrity);
      expect(red.heat.radiatorArea).toBeCloseTo(retractedArea * integrity, 3);
      if (integrity === 0) break;
    }
    expect(seen.some((x) => x > 0.2 && x < 0.9)).toBe(true);
    expect(seen.at(-1)).toBe(0);
  });

  it('damages components once the ship overheats past the damage temperature', () => {
    // A wasteful reactor recharging drained capacitors keeps heating a ship already at cutoff.
    let design = withComponent(testDesign(), 'reactor', { output: 0.5e9, efficiency: 0.05 });
    design = withComponent(design, 'capacitor', {
      capacity: 100e9,
      maxCharge: 0.5e9,
      maxDischarge: 5e9,
    });
    design = withComponent(design, 'radiator', { retractedArea: 100 });
    const battle = createBattle(duelSetup(design, testDesign(), 200_000 * KM));
    battle.giveOrder('blue', { type: 'burn', throttle: 1, duration: 3_600 });
    const integrities = () =>
      own(battle, 'blue')
        .sections.flatMap((s) => [...s.components, ...s.mounts])
        .map((c) => c.integrity);
    while (own(battle, 'blue').heat.temperature < DAMAGE_TEMPERATURE) {
      expect(Math.min(...integrities())).toBe(1);
      battle.step();
    }
    const events = battle.advance(60);
    expect(Math.min(...integrities())).toBeLessThan(1);
    expect(events.some((e) => e.type === 'component-lost' && e.side === 'blue')).toBe(true);
  });
});
