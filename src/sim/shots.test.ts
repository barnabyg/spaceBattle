import { describe, expect, it } from 'vitest';
import { beamResistance } from './armour';
import { createBattle, type Battle, type BattleEvent } from './battle';
import {
  effectiveRange,
  fullShotEnergy,
  fullStrengthRange,
  SHOT_BURN_TIME,
  SHOT_CHARGE_TIME,
  SHOT_DISPERSION,
  SHOT_MIN_SPOT,
  shotPower,
  spotRadius,
  USEFUL_INTENSITY,
} from './beams';
import { radiativeLimit } from './heat';
import {
  armedTestDesign,
  duelSetup,
  TEST_CHARGED_BEAM,
  TEST_LASER,
  TEST_NEUTRAL_BEAM,
  testDesign,
  withComponent,
  withForwardWeapon,
  withSection,
} from './testing';

/** Beyond where the test laser's shot lands at full strength, so its spot grows with range. */
const RANGE = 80_000e3;
const FULL = fullShotEnergy(TEST_LASER);
const INPUT = TEST_LASER.beamPower / TEST_LASER.efficiency;

/** A target whose forward armour no shot burns through. */
const target = () =>
  withSection(testDesign(), 'forward', { armour: { type: 'ablative', thickness: 1 } });
const duel = (blue = armedTestDesign(), range = RANGE) =>
  createBattle(duelSetup(blue, target(), range));
const own = (battle: Battle) => battle.observe('blue').ownShip;
const laser = (battle: Battle) => own(battle).weapons.lasers[0];
const status = (battle: Battle) => own(battle).weapons.readiness[0]?.status;
const fire = (battle: Battle, holdShots = false) => {
  battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely', holdShots });
};
const shotsIn = (events: readonly BattleEvent[]) =>
  events.flatMap((event) => (event.type === 'shot' ? [event] : []));

describe('shots of lasers and neutral particle beams', () => {
  it('a ship arrives with its shot ready and looses all of it in the burn time', () => {
    const battle = duel();
    expect(laser(battle)?.shot).toMatchObject({
      charge: 1,
      storedEnergy: FULL,
      fullEnergy: FULL,
      ready: true,
      loosing: false,
    });
    expect(status(battle)).toBe('no-target');
    fire(battle);
    const [shot, ...more] = shotsIn(battle.step());
    expect(more).toHaveLength(0);
    expect(shot).toMatchObject({
      attacker: 'blue',
      target: 'red',
      attack: 'laser',
      section: 'forward',
      mount: 0,
      range: RANGE,
    });
    expect(shot?.energy).toBeCloseTo(FULL, -3);
    expect(laser(battle)).toMatchObject({ firing: true, beamPower: shotPower(TEST_LASER) });
    expect(shotPower(TEST_LASER)).toBe((TEST_LASER.beamPower * SHOT_CHARGE_TIME) / SHOT_BURN_TIME);
    expect(status(battle)).toBe('firing');
    // No further shot begins while this one leaves.
    expect(shotsIn(battle.advance(SHOT_BURN_TIME - 0.2))).toHaveLength(0);
    expect(laser(battle)?.firing).toBe(true);
    battle.step();
    expect(laser(battle)?.shot?.storedEnergy).toBe(0);
    battle.step();
    expect(laser(battle)).toMatchObject({ firing: false, beamPower: 0 });
    expect(status(battle)).toBe('charging-shot');
    expect(own(battle).energyLedger.beamEmitted).toBeCloseTo(FULL, -3);
  });

  it('charges at its rated power for an hour, its losses heating the ship as it charges', () => {
    const battle = duel();
    fire(battle);
    battle.advance(SHOT_BURN_TIME);
    const spent = own(battle).energyLedger;
    battle.advance(SHOT_CHARGE_TIME / 10);
    const ship = own(battle);
    expect(ship.power.systems.weapons.supplied).toBeCloseTo(INPUT, -3);
    expect(laser(battle)?.shot?.charge).toBeCloseTo(0.1, 3);
    expect(laser(battle)?.shot?.timeToReady).toBeCloseTo(0.9 * SHOT_CHARGE_TIME, -1);
    const drawn = ship.energyLedger.delivered.weapons - spent.delivered.weapons;
    const stored = ship.energyLedger.shotStored - spent.shotStored;
    expect(stored).toBeCloseTo(drawn * TEST_LASER.efficiency, -3);
    // What it drew and did not store is heat, beside the reactor's own.
    const heat = ship.energyLedger.heatGenerated - spent.heatGenerated;
    const reactorHeat = ship.energyLedger.reactorHeat - spent.reactorHeat;
    expect(heat - reactorHeat).toBeCloseTo(drawn - stored, -3);
    // Charged, it looses the next shot by itself.
    expect(shotsIn(battle.advance(0.9 * SHOT_CHARGE_TIME - 1))).toHaveLength(0);
    expect(shotsIn(battle.advance(2))).toHaveLength(1);
  });

  it('a shot leaves without heating the ship that fires it', () => {
    const battle = duel();
    fire(battle);
    battle.advance(SHOT_BURN_TIME);
    const { energyLedger } = own(battle);
    expect(energyLedger.delivered.weapons).toBe(0);
    expect(energyLedger.heatGenerated).toBeCloseTo(energyLedger.reactorHeat, -3);
  });

  it('holding shots keeps a charged shot back, but does not interrupt one begun', () => {
    const battle = duel();
    fire(battle, true);
    expect(shotsIn(battle.advance(5))).toHaveLength(0);
    expect(own(battle).weapons.holdShots).toBe(true);
    expect(status(battle)).toBe('holding-shot');
    expect(laser(battle)?.shot).toMatchObject({ ready: true, loosing: false });
    fire(battle, false);
    expect(shotsIn(battle.advance(2))).toHaveLength(1);
    fire(battle, true);
    battle.advance(2);
    expect(laser(battle)?.firing).toBe(true);
    battle.advance(SHOT_BURN_TIME);
    expect(own(battle).energyLedger.beamEmitted).toBeCloseTo(FULL, -3);
  });

  it('a weapons order that leaves out the hold keeps the present choice', () => {
    const battle = duel();
    fire(battle, true);
    battle.step();
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    battle.advance(1);
    expect(own(battle).weapons.holdShots).toBe(true);
    expect(laser(battle)?.firing).toBe(false);
  });

  it('holding fire interrupts a shot, which must fill again before it fires', () => {
    const battle = duel();
    fire(battle);
    battle.advance(4);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
    battle.advance(1);
    expect(laser(battle)).toMatchObject({ firing: false, beamPower: 0 });
    expect(laser(battle)?.shot?.charge).toBeCloseTo(0.6, 2);
    expect(status(battle)).toBe('charging-shot');
    // It charges on while it holds fire, and does not fire a part shot when told to fire again.
    const held = laser(battle)?.shot?.storedEnergy ?? 0;
    fire(battle);
    battle.advance(60);
    expect(laser(battle)?.firing).toBe(false);
    expect(laser(battle)?.shot?.storedEnergy).toBeCloseTo(held + 60 * TEST_LASER.beamPower, -3);
  });

  it('keeps a ready shot until the target is within its effective range', () => {
    const battle = duel(armedTestDesign(), effectiveRange(TEST_LASER) * 1.01);
    fire(battle);
    expect(shotsIn(battle.advance(5))).toHaveLength(0);
    expect(status(battle)).toBe('waiting-range');
    expect(laser(battle)?.shot?.ready).toBe(true);
  });

  it('lands dispersed, wearing armour by the intensity above what it sheds by glowing', () => {
    const battle = duel();
    fire(battle);
    const events = battle.advance(SHOT_BURN_TIME + 1);
    const hit = events.find((event) => event.type === 'hit');
    const radius = spotRadius(TEST_LASER, RANGE);
    // Twenty times the area of the diffraction-limited spot.
    expect(radius).toBeCloseTo(
      Math.sqrt(SHOT_DISPERSION) * ((1.22 * TEST_LASER.wavelength * RANGE) / TEST_LASER.aperture),
      9,
    );
    const intensity = shotPower(TEST_LASER) / (Math.PI * radius ** 2);
    expect(hit).toMatchObject({ type: 'hit', section: 'forward', spotRadius: radius });
    expect(hit?.type === 'hit' ? hit.intensity : 0).toBeCloseTo(intensity, -1);
    const nose = battle.observe('red').ownShip.sections.find((s) => s.kind === 'forward');
    expect(1 - (nose?.armour.remaining ?? 1)).toBeCloseTo(
      ((intensity - radiativeLimit('ablative')) * SHOT_BURN_TIME) /
        beamResistance('ablative', 'laser'),
      6,
    );
  });

  it('lands no harder from closer than its full-strength range, its spot at its narrowest', () => {
    const full = fullStrengthRange(TEST_LASER);
    // Where twenty times the diffraction-limited spot's area is the narrowest spot's.
    expect(full).toBeCloseTo(
      ((SHOT_MIN_SPOT / Math.sqrt(SHOT_DISPERSION)) * TEST_LASER.aperture) /
        (1.22 * TEST_LASER.wavelength),
      -1,
    );
    expect(full).toBeLessThan(effectiveRange(TEST_LASER));
    expect(spotRadius(TEST_LASER, full)).toBeCloseTo(SHOT_MIN_SPOT, 9);
    expect(spotRadius(TEST_LASER, full / 10)).toBe(SHOT_MIN_SPOT);
    expect(spotRadius(TEST_LASER, 2 * full)).toBeCloseTo(2 * SHOT_MIN_SPOT, 9);
    expect(own(duel()).weapons.lasers[0]?.shot?.fullStrengthRange).toBe(full);
    // From a tenth of that range its intensity is the same, and the armour it burns.
    const worn = (range: number) => {
      const battle = duel(armedTestDesign(), range);
      fire(battle);
      const hit = battle.advance(SHOT_BURN_TIME + 1).find((event) => event.type === 'hit');
      const nose = battle.observe('red').ownShip.sections.find((s) => s.kind === 'forward');
      return {
        intensity: hit?.type === 'hit' ? hit.intensity : 0,
        worn: 1 - (nose?.armour.remaining ?? 1),
      };
    };
    const near = worn(full / 10);
    const at = worn(full);
    expect(near.intensity).toBeCloseTo(shotPower(TEST_LASER) / (Math.PI * SHOT_MIN_SPOT ** 2), -1);
    expect(near.intensity).toBeCloseTo(at.intensity, -1);
    expect(near.worn).toBeCloseTo(at.worn, 6);
    // A ship smaller than the spot takes only part of the shot.
    expect(near.worn).toBeLessThan(1);
  });

  it('reaches as far as a steady beam of its charging power would stay useful', () => {
    const tight = (power: number) => Math.sqrt(power / (Math.PI * USEFUL_INTENSITY));
    expect(effectiveRange(TEST_LASER)).toBeCloseTo(
      (tight(TEST_LASER.beamPower) * TEST_LASER.aperture) / (1.22 * TEST_LASER.wavelength),
      -1,
    );
    expect(effectiveRange(TEST_NEUTRAL_BEAM)).toBeCloseTo(
      (tight(TEST_NEUTRAL_BEAM.beamPower) - TEST_NEUTRAL_BEAM.aperture / 2) /
        TEST_NEUTRAL_BEAM.divergence,
      -1,
    );
  });

  it('a neutral particle beam fires shots too, and a charged particle beam a steady beam', () => {
    const neutral = duel(withForwardWeapon(TEST_NEUTRAL_BEAM));
    fire(neutral);
    expect(shotsIn(neutral.step())[0]).toMatchObject({ attack: 'neutral-particle' });
    expect(own(neutral).weapons.particleBeams[0]).toMatchObject({
      firing: true,
      beamPower: shotPower(TEST_NEUTRAL_BEAM),
    });
    const charged = duel(withForwardWeapon(TEST_CHARGED_BEAM), 1_000e3);
    fire(charged);
    expect(shotsIn(charged.advance(30))).toHaveLength(0);
    expect(own(charged).weapons.particleBeams[0]).toMatchObject({
      shot: null,
      firing: true,
      beamPower: TEST_CHARGED_BEAM.beamPower,
    });
    expect(own(charged).weapons.readiness[0]?.charge).toBeUndefined();
  });

  it('rolling, a shot leaves at half its power and takes twice as long', () => {
    const battle = duel();
    battle.giveOrder('blue', { type: 'roll', rolling: true });
    fire(battle);
    battle.step();
    expect(laser(battle)?.beamPower).toBe(shotPower(TEST_LASER) / 2);
    battle.advance(SHOT_BURN_TIME);
    expect(laser(battle)?.firing).toBe(true);
    battle.advance(SHOT_BURN_TIME);
    expect(laser(battle)?.firing).toBe(false);
    expect(own(battle).energyLedger.beamEmitted).toBeCloseTo(FULL, -3);
  });

  it('charges more slowly on less power, and not at all on none', () => {
    const starved = (output: number) =>
      withComponent(
        withComponent(armedTestDesign(), 'capacitor', { capacity: 0, maxDischarge: 0 }),
        'reactor',
        { output },
      );
    const slow = duel(starved(INPUT / 4));
    fire(slow);
    slow.advance(SHOT_BURN_TIME + 360);
    expect(laser(slow)?.shot?.charge).toBeCloseTo(0.025, 3);
    expect(laser(slow)?.shot?.timeToReady).toBeCloseTo(4 * 0.975 * SHOT_CHARGE_TIME, -2);
    const none = duel(starved(0));
    fire(none);
    none.advance(SHOT_BURN_TIME + 60);
    expect(laser(none)?.shot).toMatchObject({ storedEnergy: 0, timeToReady: null });
    expect(own(none).weapons.readiness[0]?.status).toBe('no-power');
  });

  it.each([0.5, 0])('a weapon at integrity %s arrives with that much of a shot', (integrity) => {
    const setup = duelSetup(armedTestDesign(), target(), RANGE);
    const condition = createBattle(setup).observe('blue').ownShip.condition;
    const battle = createBattle({
      ...setup,
      sides: setup.sides.map((side, i) =>
        i === 0
          ? {
              ...side,
              condition: {
                ...condition,
                integrity: condition.integrity.map((value, slot) =>
                  slot === 0 ? integrity : value,
                ),
              },
            }
          : side,
      ),
    });
    expect(laser(battle)?.shot?.storedEnergy).toBe(integrity * FULL);
    fire(battle);
    battle.advance(SHOT_BURN_TIME + 1);
    const ledger = own(battle).energyLedger;
    expect(ledger.beamEmitted).toBeCloseTo(integrity * FULL, -3);
    expect(ledger.shotLost).toBe(0);
    if (integrity === 0) {
      expect(own(battle).weapons.readiness[0]?.status).toBe('lost');
    } else {
      // It charges at half its rated power, towards half a shot.
      battle.advance(60);
      expect(own(battle).power.systems.weapons.supplied).toBeCloseTo(integrity * INPUT, -3);
    }
  });

  it('accounts for the energy in its shot on every step of firing and charging', () => {
    const battle = duel();
    fire(battle);
    for (let step = 0; step < 400; step++) {
      battle.step();
      const { energyLedger: ledger, weapons } = own(battle);
      const stored = weapons.lasers[0]?.shot?.storedEnergy ?? 0;
      expect(stored).toBeCloseTo(FULL + ledger.shotStored - ledger.beamEmitted, -3);
      expect(ledger.heatGenerated).toBeCloseTo(
        ledger.reactorHeat + ledger.delivered.weapons - ledger.shotStored,
        -3,
      );
    }
  });
});
