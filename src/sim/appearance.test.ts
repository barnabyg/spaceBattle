import { describe, expect, it } from 'vitest';
import { createBattle, type Battle } from './battle';
import { fromAxisAngle } from './quaternion';
import { shipShape } from './shape';
import { fullCondition } from './ship';
import { componentSlots } from './components';
import {
  armedTestDesign,
  duelSetup,
  gunnedTestDesign,
  launchingTestDesign,
  TEST_CHARGED_BEAM,
  TEST_NEUTRAL_BEAM,
  testDesign,
  testSetup,
  withForwardWeapon,
  withSection,
} from './testing';
import { vec3 } from './vector';

const KM = 1000;

const contactOf = (battle: Battle, viewer: string) => {
  const contact = battle.observe(viewer).contacts[0];
  if (!contact) throw new Error('No contact');
  return contact;
};

describe('ship appearance', () => {
  it('keeps damage outlines on radiator panels as they extend', () => {
    const design = armedTestDesign();
    const setup = duelSetup(design, design, 1e6);
    const full = fullCondition(design);
    const battle = createBattle({
      ...setup,
      sides: setup.sides.map((side) =>
        side.id === 'red'
          ? {
              ...side,
              condition: {
                ...full,
                integrity: full.integrity.map((value, index) =>
                  componentSlots(design)[index]?.component.type === 'radiator' ? 0.5 : value,
                ),
              },
            }
          : side,
      ),
    });
    const folded = battle
      .observe('red')
      .ownShip.appearance.damage?.find((d) => d.section === 'middle' && d.mount === 0);
    battle.giveOrder('red', { type: 'radiators', deployed: true });
    battle.advance(2.5);
    const midway = contactOf(battle, 'blue').appearance.damage?.find(
      (d) => d.section === 'middle' && d.mount === 0,
    );
    expect(midway?.size.y).toBeGreaterThan(folded?.size.y ?? Infinity);
    expect(midway?.wear).toBe(folded?.wear);
    battle.giveOrder('red', { type: 'radiators', deployed: false });
    expect(battle.observe('red').ownShip.appearance.damage).toContainEqual(folded);
  });
  it('continues observing new structural damage after armour is exhausted', () => {
    const design = withSection(armedTestDesign(), 'forward', {
      armour: { type: 'heavy', thickness: 0.01 },
    });
    const setup = duelSetup(armedTestDesign(), design, 1e6);
    const condition = fullCondition(design);
    const battle = createBattle({
      ...setup,
      sides: setup.sides.map((side) =>
        side.id === 'red'
          ? {
              ...side,
              condition: {
                ...condition,
                sections: { ...condition.sections, forward: { armour: 0, structure: 0.9 } },
              },
            }
          : side,
      ),
    });
    const before = battle
      .observe('red')
      .ownShip.appearance.damage?.find((d) => d.section === 'forward' && d.mount === null);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    battle.advance(15.2);
    const after = battle
      .observe('red')
      .ownShip.appearance.damage?.find((d) => d.section === 'forward' && d.mount === null);
    expect(after?.wear).toBeGreaterThan(before?.wear ?? Infinity);
  });
  it('observes persistent surface damage only after damage, without exposing unresolved parts', () => {
    const battle = createBattle(duelSetup(armedTestDesign(), armedTestDesign(), 1e6));
    expect(battle.observe('red').ownShip.appearance.damage).toEqual([]);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    battle.advance(15.2);
    const damage = battle.observe('red').ownShip.appearance.damage;
    expect(damage).toEqual(
      expect.arrayContaining([expect.objectContaining({ section: 'forward' })]),
    );
    expect(damage?.some((d) => d.wear > 0)).toBe(true);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
    battle.advance(1);
    expect(battle.observe('red').ownShip.appearance.damage).toEqual(damage);
    const far = createBattle(duelSetup(armedTestDesign(), armedTestDesign(), 1e10));
    expect(contactOf(far, 'blue').appearance.damage).toEqual([]);
  });
  it.each([
    ['laser', armedTestDesign()],
    ['charged-particle-beam', withForwardWeapon(TEST_CHARGED_BEAM)],
    ['neutral-particle-beam', withForwardWeapon(TEST_NEUTRAL_BEAM)],
  ] as const)(
    'observes an actual %s discharge and hides unresolved enemy sources',
    (kind, design) => {
      const battle = createBattle(duelSetup(design, testDesign(), 1e6));
      battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
      battle.step();
      const own = battle.observe('blue').ownShip.appearance.firing;
      expect(own).toEqual([expect.objectContaining({ section: 'forward', mount: 0, kind })]);
      expect(contactOf(battle, 'red').appearance.firing).toEqual(own);
      battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
      battle.step();
      expect(battle.observe('blue').ownShip.appearance.firing).toEqual([]);
      const far = createBattle(duelSetup(design, testDesign(), 1e10));
      far.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
      far.step();
      expect(contactOf(far, 'red').appearance.firing).toEqual([]);
    },
  );

  it('shows a launcher cue for an actual launch and clears it during reloading', () => {
    const battle = createBattle(duelSetup(launchingTestDesign(2), testDesign(), 1e6));
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles: 1 });
    battle.step();
    expect(battle.observe('blue').ownShip.appearance.firing).toEqual([
      expect.objectContaining({ section: 'forward', mount: 0, kind: 'launcher' }),
    ]);
    battle.step();
    expect(battle.observe('blue').ownShip.appearance.firing).toEqual([]);
  });
  it('shows source cues only for actual discharges, at their firing mount', () => {
    const battle = createBattle(duelSetup(gunnedTestDesign(10), testDesign(), 1e6));
    battle.giveOrder('blue', {
      type: 'weapons',
      target: 'red',
      mode: 'fire-freely',
      longRangeSlugs: true,
    });
    battle.step();
    expect(battle.observe('blue').ownShip.appearance.firing).toEqual([]);
    let fired = false;
    for (let i = 0; i < 30 && !fired; i++) {
      battle.step();
      fired = (battle.observe('blue').ownShip.appearance.firing?.length ?? 0) > 0;
    }
    expect(fired).toBe(true);
    expect(battle.observe('blue').ownShip.appearance.firing).toEqual([
      expect.objectContaining({ section: 'forward', mount: 0, kind: 'kinetic-gun' }),
    ]);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
    battle.step();
    expect(battle.observe('blue').ownShip.appearance.firing).toEqual([]);
  });
  it('shows each side how the other ship looks: radiators, temperature, thrust and shape', () => {
    // Close enough for blue's sensor to make out every part of red.
    const battle = createBattle({
      ...testSetup(),
      scenario: duelSetup(testDesign(), testDesign(), 1_000 * KM).scenario,
    });
    battle.giveOrder('red', { type: 'radiators', deployed: true });
    battle.giveOrder('red', { type: 'burn', throttle: 0.5, duration: 600 });
    battle.advance(60);
    const red = battle.observe('red').ownShip;
    const seen = contactOf(battle, 'blue').appearance;
    expect(seen.radiatorsDeployed).toBe(true);
    expect(seen.temperature).toBe(red.heat.temperature);
    expect(seen.thrust).toBe(red.thrust);
    expect(seen.thrust).toBeGreaterThan(0);
    const shape = shipShape(testDesign(), red.propellantMass, true);
    expect(seen.outline).toStrictEqual(shape);
    expect(seen.parts).toEqual(expect.arrayContaining([...shape]));
    expect(seen.parts).toHaveLength(shape.length);
    // A side sees its own ship the same way.
    expect(red.appearance).toMatchObject({
      radiatorsDeployed: true,
      temperature: seen.temperature,
      thrust: seen.thrust,
      parts: shape,
    });
  });

  it('shows where a beam is landing on the ship, in its body frame', () => {
    // Red's nose is armoured thickly enough to outlast the shot.
    const armoured = withSection(testDesign(), 'forward', {
      armour: { type: 'ablative', thickness: 1 },
    });
    const battle = createBattle(duelSetup(armedTestDesign(), armoured, 30_000 * KM));
    expect(contactOf(battle, 'blue').appearance.beamsLanding).toEqual([]);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    battle.advance(5); // Observe during the shot, after its light has reached red.
    const red = contactOf(battle, 'blue').appearance;
    // Red faces blue nose-on, so the beam lands on the middle of its nose, give or take blue's
    // tracking error of a few millimetres.
    const nose = red.parts.find((p) => p.section === 'forward' && p.mount === null);
    expect(red.beamsLanding).toHaveLength(1);
    const landing = red.beamsLanding[0];
    expect(landing?.point.x).toBeCloseTo(nose?.max.x ?? NaN, 6);
    expect(landing?.point.y).toBeCloseTo(0, 2);
    expect(landing?.point.z).toBeCloseTo(0, 2);
    expect(landing?.power).toBeGreaterThan(0);
    expect(landing?.spotRadius).toBeGreaterThan(0);
    expect(battle.observe('red').ownShip.appearance.beamsLanding).toStrictEqual(red.beamsLanding);

    // Once blue holds fire and the last light has arrived, nothing is landing.
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'hold-fire' });
    battle.advance(1);
    expect(contactOf(battle, 'blue').appearance.beamsLanding).toEqual([]);
  });

  it('leaves out the parts that are lost', () => {
    // Red turned side-on so its +y face, with the radiator folded on it, faces blue's laser.
    const sideOn = fromAxisAngle(vec3(0, 0, 1), Math.PI / 2);
    const battle = createBattle(duelSetup(armedTestDesign(), testDesign(), 30_000 * KM, sideOn));
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    const radiator = (b: Battle) =>
      contactOf(b, 'blue').appearance.parts.some((p) => p.section === 'middle' && p.mount === 0);
    // Before the shot's light arrives, a tenth of a second away.
    battle.step();
    expect(radiator(battle)).toBe(true);
    let lost = false;
    for (let t = 0; t < 120 && !lost; t++) {
      lost = battle.advance(1).some((e) => e.type === 'component-lost' && e.side === 'red');
    }
    expect(lost).toBe(true);
    expect(radiator(battle)).toBe(false);
  });
});
