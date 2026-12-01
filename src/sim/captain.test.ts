import { describe, expect, it } from 'vitest';
import { archetypeDesign } from '../data/testing';
import { OPENING_PASS, scenarioFor } from '../data/scenarios';
import {
  createBattle,
  type Battle,
  type BattleEvent,
  type BattleSetup,
  type CaptainSkill,
  type SideObservation,
  type SideSetup,
} from './battle';
import { createComputerCaptain } from './captain';
import { DECISION_INTERVAL, runBattle, withComputerCaptains } from './command';
import {
  designComponent,
  designComponentsOfType,
  type Design,
  type MountedComponentDesign,
} from './design';
import type { Order } from './orders';
import { IDENTITY, type Quat } from './quaternion';
import {
  antiMissileTestDesign,
  armedTestDesign,
  defendedTestDesign,
  duelSetup,
  launchingTestDesign,
  TEST_CHARGED_BEAM,
  TEST_KINETIC_GUN,
  TEST_LASER,
  TEST_LAUNCHER,
  TEST_NUCLEAR_MISSILE,
  testDesign,
  testMagazine,
  withComponent,
  withSection,
  armouredAllOver,
} from './testing';
import { distance, dot, normalize, sub, vec3 } from './vector';
import {
  effectiveRange,
  fullStrengthRange,
  SHOT_CHARGE_TIME,
  USEFUL_SHOT_INTENSITY,
} from './beams';
import { sureRange } from './kinetic';

const KM = 1000;
const HOUR = 3_600;

const reachOf = (design: Design) =>
  Math.max(...designComponentsOfType(design, 'laser').map(effectiveRange));
const LANCE_REACH = reachOf(archetypeDesign('lance'));
const BASTION_REACH = reachOf(archetypeDesign('bastion'));

/** Two hand-made designs at rest `range` apart, both commanded by the computer. */
const computerDuel = (blue: string, red: string, range: number): BattleSetup => {
  const setup = duelSetup(archetypeDesign(blue), archetypeDesign(red), range);
  return { ...setup, sides: setup.sides.map((side) => ({ ...side, commander: 'computer' })) };
};

/** A player who gives no orders in blue's `blue`, against the computer in `red`. */
const againstIdlePlayer = (blue: Design, red: Design, range: number): Battle =>
  withComputerCaptains(createBattle(duelSetup(blue, red, range)));

/** A copy of an observation that throws if anything tries to change it. */
const frozen = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};

const redOf = (setup: BattleSetup): SideSetup => {
  const red = setup.sides.find((side) => side.id === 'red');
  if (!red) throw new Error('No red side');
  return red;
};

const range = (observation: SideObservation) =>
  distance(observation.ownShip.position, observation.contacts[0]?.position ?? { x: 0, y: 0, z: 0 });

/** Every computer side's battle has been decided: one lost by destruction or disablement. */
const expectDecided = (battle: Battle) => {
  const outcome = battle.outcome;
  expect(outcome).not.toBeNull();
  const losses = outcome?.sides.flatMap((side) => (side.loss ? [side.loss.result] : [])) ?? [];
  expect(losses.length).toBeGreaterThan(0);
  expect(losses.every((result) => result === 'destroyed' || result === 'disabled')).toBe(true);
};

describe('computer captain', () => {
  it('commands its ship only through orders, from what its side observes', () => {
    const setup = computerDuel('lance', 'bastion', 170_000 * KM);
    const duration = 1_200;
    const commanded = runBattle(setup, { maxTime: duration });

    // The same battle with each captain handed a frozen copy of its side's observation, and the
    // orders it returns given by hand: the battle accepts each one, and it plays out the same.
    const battle = createBattle(setup);
    const captains = setup.sides.map((side) => createComputerCaptain(side));
    const given = new Set<Order['type']>();
    while (battle.time < duration - 1e-9 && !battle.outcome) {
      for (const captain of captains) {
        for (const order of captain.decide(frozen(structuredClone(battle.observe(captain.side))))) {
          battle.giveOrder(captain.side, order);
          given.add(order.type);
        }
      }
      battle.advance(DECISION_INTERVAL);
    }

    expect(given).toEqual(new Set(['weapons', 'manoeuvre', 'radiators', 'power']));
    expect(battle.time).toBe(commanded.time);
    expect(battle.observe('blue')).toStrictEqual(commanded.observe('blue'));
    expect(battle.observe('red')).toStrictEqual(commanded.observe('red'));
  });

  it('leaves a player side to the player', () => {
    const battle = againstIdlePlayer(
      archetypeDesign('lance'),
      archetypeDesign('bastion'),
      1e5 * KM,
    );
    battle.advance(60);
    const player = battle.observe('blue').ownShip;
    expect(player.manoeuvre).toBeNull();
    expect(player.weapons).toMatchObject({ target: null, mode: 'hold-fire' });
    expect(battle.observe('red').ownShip.weapons).toMatchObject({
      target: 'blue',
      mode: 'fire-freely',
    });
  });

  it('outranging its enemy, holds just inside its own reach, where its shots only scratch ablative armour', () => {
    const battle = againstIdlePlayer(
      archetypeDesign('lance'),
      archetypeDesign('bastion'),
      200_000 * KM,
    );
    battle.advance(10);
    const order = battle.observe('red').ownShip.manoeuvre;
    expect(order?.goal).toBe('hold');
    expect(order?.range).toBeGreaterThan(LANCE_REACH);
    expect(order?.range).toBeLessThan(BASTION_REACH);

    // Up to its first shots landing, and the minute after.
    const events: BattleEvent[] = [];
    const redHits = () =>
      events.flatMap((e) => (e.type === 'hit' && e.attacker === 'red' ? [e] : []));
    while (redHits().length === 0 && battle.time < 12 * HOUR) events.push(...battle.advance(60));
    events.push(...battle.advance(60));
    const hits = redHits();
    expect(hits.length).toBeGreaterThan(0);
    // With the enemy not closing, it does not hold its shots: both lasers fired.
    expect(events.filter((e) => e.type === 'shot' && e.attacker === 'red')).toHaveLength(2);
    // Every hit landed from beyond the reach of the enemy's laser...
    for (const hit of hits) expect(hit.range).toBeGreaterThan(LANCE_REACH);
    // ...near the edge of its own, where a shot lands only a little above what fire control
    // counts as useful: it burns millimetres off the Lance's ablative armour.
    for (const hit of hits.filter((h) => h.mount === null)) {
      expect(hit.intensity).toBeLessThan(1.5 * USEFUL_SHOT_INTENSITY);
    }
    const lance = battle.observe('blue').ownShip;
    for (const section of lance.sections) {
      expect(section.armour.remaining).toBeGreaterThan(0.8 * section.armour.thickness);
    }
    expect(lance.sections.some((s) => s.armour.remaining < s.armour.thickness)).toBe(true);
  }, 20_000); // Simulates hours of battle; takes a few seconds.

  it('outranged, makes firing passes: drive first, no braking under fire, back only while it can afford it', () => {
    // An idle Bastion, armoured so heavily that the passes cannot finish it.
    let target = archetypeDesign('bastion');
    for (const kind of ['forward', 'middle', 'engine'] as const) {
      target = withSection(target, kind, { armour: { type: 'ablative', thickness: 2 } });
    }
    const battle = againstIdlePlayer(
      target,
      withComponent(archetypeDesign('lance'), 'sensor', { aperture: 6 }),
      200_000 * KM,
    );
    battle.advance(10);
    let red = battle.observe('red').ownShip;
    // Its sensor makes out Bastion's laser even this far off, so it knows it is outranged: it
    // builds speed for a pass instead of settling on a range, radiators in, drive first.
    expect(red.manoeuvre).toBeNull();
    expect(red.attitude?.mode).toBe('direction');
    expect(red.power.priorities[0]).toBe('drive');
    expect(red.heat.radiatorsDeployed).toBe(false);
    // Turned towards the enemy, it burns.
    battle.advance(300);
    red = battle.observe('red').ownShip;
    expect(red.thrust).toBeGreaterThan(0);

    const closingSpeed = () => {
      const seen = battle.observe('red');
      const contact = seen.contacts[0];
      if (!contact) throw new Error('No contact');
      const offset = sub(contact.position, seen.ownShip.position);
      return dot(sub(seen.ownShip.velocity, contact.velocity), normalize(offset));
    };
    let passes = 0;
    let closing = closingSpeed();
    let entering: number | null = null;
    let slowest = Infinity;
    const events: BattleEvent[] = [];
    while (passes < 2 && !red.withdrawing) {
      if (battle.outcome || battle.time > 12 * HOUR) throw new Error('The passes never ended');
      events.push(...battle.advance(10));
      red = battle.observe('red').ownShip;
      const now = closingSpeed();
      // Inside the Bastion's reach on the first approach, it never brakes.
      if (passes === 0 && now > 0 && range(battle.observe('red')) < BASTION_REACH) {
        entering ??= now;
        slowest = Math.min(slowest, now);
      }
      if (closing > 0 && now <= 0) passes += 1;
      closing = now;
    }
    expect(entering).not.toBeNull();
    expect(slowest).toBeGreaterThan(0.9 * (entering ?? 0));
    expect(red.energyLedger.beamEmitted).toBeGreaterThan(0);
    // Delta-v to spare after its first pass took it back for a second...
    expect(passes).toBe(2);
    // ...but not for a third: it withdraws with its reserve intact, and says why.
    events.push(...battle.advance(60));
    red = battle.observe('red').ownShip;
    expect(red.withdrawing).toBe(true);
    expect(events.find((e) => e.type === 'withdrawal')).toMatchObject({ reason: 'no-pass' });
    expect(red.deltaV).toBeGreaterThan(red.reserve);
  }, 60_000); // Simulates hours of battle; takes a few seconds.

  it('makes firing passes no faster than it can turn back from inside the reach of its guns', () => {
    // A player in a Sling closes to 500 km on the computer's Sling, which makes firing passes.
    // Rather than fly through so fast that it coasts tens of thousands of kilometres out of the
    // fight before it can turn back, it slows outside its guns' reach to a speed it can turn
    // round from within it, and does not brake once inside.
    const sling = archetypeDesign('sling');
    const setup = duelSetup(sling, sling, 0);
    const battle = withComputerCaptains(
      createBattle({ ...setup, scenario: scenarioFor(OPENING_PASS, [sling, sling]) }),
    );
    battle.giveOrder('blue', { type: 'manoeuvre', goal: 'close', range: 500 * KM });
    const reach = Math.max(...designComponentsOfType(sling, 'kinetic-gun').map(sureRange));
    const closingSpeed = () => {
      const seen = battle.observe('red');
      const contact = seen.contacts[0];
      if (!contact) throw new Error('No contact');
      const offset = sub(contact.position, seen.ownShip.position);
      return dot(sub(seen.ownShip.velocity, contact.velocity), normalize(offset));
    };
    while (range(battle.observe('red')) > reach) {
      if (battle.outcome || battle.time > 12 * HOUR) throw new Error('Red never came in reach');
      battle.advance(10);
    }
    const red = battle.observe('red').ownShip;
    const entering = closingSpeed();
    const acceleration = designComponent(sling, 'drive').thrust / red.mass;
    // Coasting while it turns round, then braking at full thrust.
    const turnBack = entering * red.turnRoundTime + entering ** 2 / (2 * acceleration);
    expect(entering).toBeGreaterThan(0);
    expect(turnBack).toBeLessThan(reach);
    let slowest = entering;
    let closing = entering;
    while (closing > 0 && !battle.outcome) {
      battle.advance(10);
      closing = closingSpeed();
      if (closing > 0) slowest = Math.min(slowest, closing);
    }
    expect(slowest).toBeGreaterThan(0.9 * entering);
  }, 60_000); // Simulates hours of battle; takes a few seconds.

  it('holds its kinetic guns until the enemy is too close to dodge their slugs, then hits', () => {
    const battle = againstIdlePlayer(testDesign(), archetypeDesign('sling'), 5_000 * KM);
    battle.advance(10);
    let red = battle.observe('red').ownShip;
    const reach = red.weapons.kineticGuns[0]?.effectiveRange ?? 0;
    expect(reach).toBeGreaterThan(5_000 * KM);
    // In its guns' reach but far enough off for slugs to be dodged, it holds fire and closes.
    expect(red.weapons.mode).toBe('hold-fire');
    expect(red.manoeuvre?.goal).toBe('hold');
    expect(red.manoeuvre?.range).toBeLessThan(1_000 * KM);
    const events: BattleEvent[] = [];
    while (red.weapons.ammunition.slugs === red.weapons.ammunition.slugCapacity) {
      if (battle.time > 6 * HOUR) throw new Error('Red never fired');
      events.push(...battle.advance(60));
      red = battle.observe('red').ownShip;
    }
    expect(range(battle.observe('red'))).toBeLessThan(1_000 * KM);
    events.push(...battle.advance(600));
    red = battle.observe('red').ownShip;
    const fired = red.weapons.ammunition.slugCapacity - red.weapons.ammunition.slugs;
    const hits = events.filter((e) => e.type === 'impact' && e.munition === 'slug').length;
    expect(hits).toBeGreaterThan(0.8 * (fired - battle.observe('red').munitions.length));
  }, 20_000);

  it('dodges slugs fired from too far off to hit a ship that moves', () => {
    // A player in the Sling fires at the computer's Torch from 25,000 km, inside its guns' reach.
    const battle = againstIdlePlayer(
      archetypeDesign('sling'),
      archetypeDesign('torch'),
      25_000 * KM,
    );
    battle.giveOrder('blue', {
      type: 'weapons',
      target: 'red',
      mode: 'fire-freely',
      longRangeSlugs: true,
    });
    const events = battle.advance(1_800);
    const blue = battle.observe('blue').ownShip;
    const fired = blue.weapons.ammunition.slugCapacity - blue.weapons.ammunition.slugs;
    expect(fired).toBeGreaterThan(100);
    const hits = events.filter((e) => e.type === 'impact' && e.munition === 'slug').length;
    expect(hits).toBeLessThan(0.1 * fired);
  }, 20_000);

  it('keeps closing under a stream of slugs from far off, and fires its own guns', () => {
    // A player in a Sling fires freely from the start of an opening pass, as far off as its fire
    // control allows. Dodging only what would hit, the computer's Sling keeps to its course
    // between pushes rather than turning back and forth, and comes within its own guns' reach.
    const sling = archetypeDesign('sling');
    const setup = duelSetup(sling, sling, 0);
    const battle = withComputerCaptains(
      createBattle({ ...setup, scenario: scenarioFor(OPENING_PASS, [sling, sling]) }),
    );
    battle.giveOrder('blue', {
      type: 'weapons',
      target: 'red',
      mode: 'fire-freely',
      longRangeSlugs: true,
    });
    let red = battle.observe('red').ownShip;
    const start = red.deltaV;
    while (red.weapons.ammunition.slugs === red.weapons.ammunition.slugCapacity) {
      if (battle.outcome || red.withdrawing) throw new Error('Red never fired');
      battle.advance(60);
      red = battle.observe('red').ownShip;
    }
    // ...with well over a third of its delta-v to spare above its reserve.
    expect(red.deltaV - red.reserve).toBeGreaterThan(0.35 * (start - red.reserve));
  }, 60_000); // Simulates hours of battle; takes a few seconds.

  it('closes within the short reach of its charged particle beam and fires it', () => {
    const battle = againstIdlePlayer(testDesign(), archetypeDesign('torch'), 60_000 * KM);
    battle.advance(10);
    let red = battle.observe('red').ownShip;
    const reach = red.weapons.particleBeams[0]?.effectiveRange ?? 0;
    expect(reach).toBeLessThan(60_000 * KM);
    expect(red.manoeuvre?.goal).toBe('hold');
    expect(red.manoeuvre?.range).toBeLessThan(reach);
    const events: BattleEvent[] = [];
    while (!red.weapons.particleBeams.some((beam) => beam.firing)) {
      if (battle.time > 6 * HOUR) throw new Error('Red never fired');
      events.push(...battle.advance(60));
      red = battle.observe('red').ownShip;
    }
    events.push(...battle.advance(60));
    expect(
      events.some(
        (e) => e.type === 'hit' && e.attacker === 'red' && e.attack === 'charged-particle',
      ),
    ).toBe(true);
  }, 20_000);

  it('launches a salvo of missiles once the enemy is within their reach, and another once it lands', () => {
    const quiver = archetypeDesign('quiver');
    const far = againstIdlePlayer(testDesign(), quiver, 200_000 * KM);
    expect(far.advance(60).some((e) => e.type === 'launch')).toBe(false);

    // Armour thick enough to stop its missiles outright, so the battle goes on for a second salvo.
    const battle = againstIdlePlayer(armouredAllOver(testDesign()), quiver, 30_000 * KM);
    const reach = battle.observe('red').ownShip.weapons.ammunition.missileDesigns[0]?.reach ?? 0;
    expect(reach).toBeGreaterThan(30_000 * KM);
    const first = battle.advance(10).filter((e) => e.type === 'launch');
    const launchers = quiver.sections.flatMap((s) => s.mounts).filter((m) => m.type === 'launcher');
    expect(first).toHaveLength(launchers.length);
    expect(first.every((e) => e.attacker === 'red' && e.target === 'blue')).toBe(true);
    // One salvo at a time: no more while the first is on its way.
    const events: BattleEvent[] = [];
    while (battle.observe('red').munitions.length > 0) {
      if (battle.time > 2 * HOUR) throw new Error('Missiles still in flight');
      events.push(...battle.step());
    }
    expect(events.some((e) => e.type === 'launch')).toBe(false);
    expect(events.some((e) => e.type === 'impact' && e.munition === 'missile')).toBe(true);
    expect(battle.outcome).toBeNull();
    expect(battle.advance(10).filter((e) => e.type === 'launch')).toHaveLength(launchers.length);
  });

  it('with one launcher, launches salvos of several missiles a reload apart, half of those left at most', () => {
    /** The size of each salvo red's lone launcher launches at an idle player, to its last. */
    const salvos = (missiles: number): number[] => {
      // Armour thick enough to stop its missiles outright, so the battle goes on.
      const battle = againstIdlePlayer(
        armouredAllOver(testDesign()),
        launchingTestDesign(missiles),
        20_000 * KM,
      );
      const sizes: number[] = [];
      let launched = 0;
      // With its last missile gone it has nothing left to fight with, and withdraws.
      while (!battle.observe('red').ownShip.withdrawing) {
        if (battle.time > 12 * HOUR || battle.outcome) throw new Error('Missiles still to launch');
        launched += battle.advance(1).filter((e) => e.type === 'launch').length;
        // A salvo is over once all of it has landed: the captain launches no other before then.
        if (launched > 0 && battle.observe('red').munitions.length === 0) {
          sizes.push(launched);
          launched = 0;
        }
      }
      return launched > 0 ? [...sizes, launched] : sizes;
    };
    // Four at a time while half its missiles cover that, then half of what is left.
    expect(salvos(12)).toEqual([4, 4, 2, 1, 1]);
    expect(salvos(3)).toEqual([2, 1]);

    // The missiles of a salvo leave as the launcher reloads, and are all in flight together.
    const battle = againstIdlePlayer(
      armouredAllOver(testDesign()),
      launchingTestDesign(12),
      20_000 * KM,
    );
    const launches = battle.advance(60).filter((e) => e.type === 'launch');
    expect(launches).toHaveLength(4);
    const gaps = launches.slice(1).map((e, i) => e.time - (launches[i]?.time ?? 0));
    for (const gap of gaps) expect(gap).toBeCloseTo(TEST_LAUNCHER.reloadTime, 0);
    expect(battle.observe('red').munitions).toHaveLength(4);
  }, 60_000); // Simulates hours of battle; takes a few seconds.

  it('keeps automatic missile defence on, and launches its anti-ship missiles at the enemy', () => {
    const bulwark = archetypeDesign('bulwark');
    const battle = againstIdlePlayer(testDesign(), bulwark, 30_000 * KM);
    battle.giveOrder('red', { type: 'anti-missile', automatic: false });
    const launches = battle.advance(10).filter((e) => e.type === 'launch');
    expect(battle.observe('red').ownShip.weapons.antiMissile.automatic).toBe(true);
    const launchers = bulwark.sections
      .flatMap((s) => s.mounts)
      .filter((m) => m.type === 'launcher');
    expect(launches).toHaveLength(launchers.length);
    expect(launches.every((e) => e.attacker === 'red' && e.target === 'blue')).toBe(true);
    for (const missile of battle.observe('red').munitions) {
      expect(missile).toMatchObject({ kind: 'missile', name: 'Spike', role: 'anti-ship' });
    }
  });

  it('faces anti-missile missiles that shoot down its missiles without any order', () => {
    // An idle player in the Bulwark gives no orders; its automatic missile defence is on.
    const battle = againstIdlePlayer(
      archetypeDesign('bulwark'),
      archetypeDesign('quiver'),
      40_000 * KM,
    );
    const events: BattleEvent[] = [];
    while (!events.some((e) => e.type === 'intercept')) {
      if (battle.time > 2 * HOUR || battle.outcome) throw new Error('No missile was shot down');
      events.push(...battle.advance(60));
    }
    const intercept = events.find((e) => e.type === 'intercept');
    expect(intercept).toMatchObject({
      side: 'blue',
      attacker: 'red',
      weapon: 'anti-missile-missile',
    });
  }, 20_000);

  it('keeps its point defence on missiles, and on the ship once it has nothing else', () => {
    const armed = withSection(defendedTestDesign(), 'forward', {
      ...defendedTestDesign().sections[0],
      mounts: [TEST_LASER],
    });
    const battle = againstIdlePlayer(testDesign(), armed, 20 * KM);
    battle.advance(10);
    expect(battle.observe('red').ownShip.weapons.pointDefencePriority).toBe('missiles');

    // With only point defence, it turns it on the enemy ship and fights at its short reach.
    const lastResort = againstIdlePlayer(testDesign(), defendedTestDesign(), 100 * KM);
    const firedOn = (events: readonly BattleEvent[]) =>
      events.some(
        (e) => e.type === 'impact' && e.attacker === 'red' && e.munition === 'point-defence',
      );
    while (!firedOn(lastResort.advance(10))) {
      if (lastResort.time > 1_200 || lastResort.outcome) throw new Error('Red never fired on blue');
    }
    const red = lastResort.observe('red').ownShip;
    expect(red.weapons.pointDefencePriority).toBe('missiles-then-ship');
    expect(red.manoeuvre?.range).toBeLessThan(red.weapons.pointDefence[0]?.effectiveRange ?? 0);
  });

  it('faces point defence that shoots down its missiles without any order', () => {
    // An idle player in the Rampart gives no orders; its point defence is on missiles from the start.
    const battle = againstIdlePlayer(
      archetypeDesign('rampart'),
      archetypeDesign('quiver'),
      40_000 * KM,
    );
    const events: BattleEvent[] = [];
    while (!events.some((e) => e.type === 'intercept')) {
      if (battle.time > 2 * HOUR || battle.outcome) throw new Error('No missile was shot down');
      events.push(...battle.advance(60));
    }
    const intercept = events.find((e) => e.type === 'intercept');
    expect(intercept).toMatchObject({ side: 'blue', attacker: 'red', weapon: 'point-defence' });
  }, 20_000);

  /** A player in blue's `blue` who launches `missiles` at red at once, and the computer in red. */
  const underMissileAttack = (blue: Design, red: Design, at: number, missiles: number): Battle => {
    const battle = createBattle(duelSetup(blue, red, at));
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles });
    return battle;
  };

  /** Advances the battle until an event turns up, failing if none has by `limit` seconds. */
  const until = (
    battle: Battle,
    found: (e: BattleEvent) => boolean,
    limit: number,
  ): BattleEvent[] => {
    const events: BattleEvent[] = [];
    while (!events.some(found)) {
      if (battle.time > limit || battle.outcome) throw new Error('It never happened');
      events.push(...battle.advance(10));
    }
    return events;
  };

  it.each([
    ['laser', 'lance', 50_000, (e: BattleEvent) => e.type === 'hit' && e.attack === 'laser'],
    [
      'kinetic gun',
      'sling',
      1_000,
      (e: BattleEvent) => e.type === 'impact' && e.munition === 'slug',
    ],
    [
      'missile with a kinetic warhead',
      'quiver',
      30_000,
      (e: BattleEvent) => e.type === 'impact' && e.munition === 'missile',
    ],
    ['missile with a nuclear warhead', 'pyre', 30_000, (e: BattleEvent) => e.type === 'detonation'],
    [
      'charged particle beam',
      'torch',
      10_000,
      (e: BattleEvent) => e.type === 'hit' && e.attack === 'charged-particle',
    ],
    [
      'neutral particle beam',
      'needle',
      50_000,
      (e: BattleEvent) => e.type === 'hit' && e.attack === 'neutral-particle',
    ],
  ])('fires its %s at the enemy ship', (_, design, at, landed) => {
    const battle = againstIdlePlayer(testDesign(), archetypeDesign(design), at * KM);
    const events = until(battle, (e) => 'attacker' in e && e.attacker === 'red' && landed(e), HOUR);
    expect(events.find(landed)).toMatchObject({ attacker: 'red', target: 'blue' });
  });

  it.each([
    ['point defence', defendedTestDesign(), 'point-defence'],
    ['anti-missile missiles', antiMissileTestDesign(), 'anti-missile-missile'],
  ] as const)('fires its %s at incoming missiles', (_, red, weapon) => {
    const battle = withComputerCaptains(
      underMissileAttack(launchingTestDesign(2), red, 20_000 * KM, 2),
    );
    const events = until(battle, (e) => e.type === 'intercept', HOUR);
    expect(events.find((e) => e.type === 'intercept')).toMatchObject({ side: 'red', weapon });
  });

  it('under missile attack, keeps its launchers for anti-missile missiles and its power for the weapons', () => {
    // Both sides are in reach of each other's anti-ship missiles; blue launches first.
    const battle = underMissileAttack(
      launchingTestDesign(4, { launchers: 2 }),
      antiMissileTestDesign({ antiMissiles: 8, missiles: 4, launchers: 2 }),
      20_000 * KM,
      4,
    );
    battle.advance(15);
    const commanded = withComputerCaptains(battle);
    const inbound = () =>
      commanded.observe('red').munitions.some((m) => m.kind === 'missile' && m.attacker === 'blue');
    expect(inbound()).toBe(true);
    const events: BattleEvent[] = [];
    while (inbound()) {
      if (commanded.time > HOUR || commanded.outcome) throw new Error('Missiles still inbound');
      events.push(...commanded.advance(1));
      const red = commanded.observe('red').ownShip;
      expect(red.power.priorities[0]).toBe('weapons');
      expect(red.weapons.pointDefencePriority).toBe('missiles');
    }
    const launches = events.filter((e) => e.type === 'launch' && e.attacker === 'red');
    expect(launches.length).toBeGreaterThan(0);
    // Every missile it launched while under attack went after an incoming missile.
    for (const launch of launches) {
      expect(launch.type === 'launch' && typeof launch.target).toBe('object');
    }
    // Once they are dealt with, it launches at the enemy ship.
    const after = until(commanded, (e) => e.type === 'launch' && e.attacker === 'red', HOUR);
    expect(after.find((e) => e.type === 'launch')).toMatchObject({ target: 'blue' });
  }, 20_000);

  it('sends a second anti-missile missile at each nuclear missile', () => {
    const battle = withComputerCaptains(
      underMissileAttack(
        launchingTestDesign(1, { missile: TEST_NUCLEAR_MISSILE }),
        antiMissileTestDesign({ antiMissiles: 4, launchers: 2 }),
        20_000 * KM,
        1,
      ),
    );
    let most = 0;
    while (battle.observe('red').munitions.some((m) => m.attacker === 'blue') || battle.time < 60) {
      if (battle.time > HOUR || battle.outcome) break;
      battle.advance(1);
      const { engagements } = battle.observe('red').ownShip.weapons.antiMissile;
      most = Math.max(most, engagements.length);
    }
    expect(most).toBe(2);
  }, 20_000);

  it('retracts its radiators as a nuclear missile closes in', () => {
    // Unarmed against nuclear missiles, the computer has its radiators out for the fight.
    const battle = withComputerCaptains(
      underMissileAttack(
        launchingTestDesign(2, { missile: TEST_NUCLEAR_MISSILE }),
        testDesign(),
        20_000 * KM,
        1,
      ),
    );
    battle.advance(10);
    expect(battle.observe('red').ownShip.heat.radiatorsDeployed).toBe(true);
    const events = until(battle, (e) => e.type === 'detonation', HOUR);
    expect(events.some((e) => e.type === 'detonation')).toBe(true);
    expect(battle.observe('red').ownShip.heat.radiatorsDeployed).toBe(false);
  }, 20_000);

  it('heads for its fighting range from far off faster than its autopilot would', () => {
    // At the autopilot's own cruising speed it would take over nine hours to get there.
    const battle = againstIdlePlayer(testDesign(), archetypeDesign('torch'), 200_000 * KM);
    until(battle, (e) => e.type === 'hit' && e.attacker === 'red', 7 * HOUR);
    expect(battle.observe('red').ownShip.deltaV).toBeGreaterThan(0);
  }, 20_000);

  it('deploys its radiators when it runs hot, and retracts them once cool', () => {
    const setup = duelSetup(archetypeDesign('lance'), archetypeDesign('bastion'), 300_000 * KM);
    const observation = createBattle(setup).observe('red');
    const withHeat = (
      temperature: number,
      radiatorsDeployed: boolean,
      radiatorDeploymentRemaining = 0,
    ): SideObservation => ({
      ...observation,
      ownShip: {
        ...observation.ownShip,
        heat: {
          ...observation.ownShip.heat,
          temperature,
          radiatorsDeployed,
          radiatorDeploymentRemaining,
        },
      },
    });
    const radiators = (temperature: number, deployed: boolean) =>
      createComputerCaptain(redOf(setup))
        .decide(withHeat(temperature, deployed))
        .find((order) => order.type === 'radiators');

    expect(radiators(300, false)).toBeUndefined();
    expect(radiators(800, false)).toEqual({ type: 'radiators', deployed: true });
    // Out of reach, the radiators stay out until the ship has cooled well down.
    expect(radiators(600, true)).toBeUndefined();
    expect(radiators(350, true)).toEqual({ type: 'radiators', deployed: false });
    const pendingOrder = (temperature: number) =>
      createComputerCaptain(redOf(setup))
        .decide(withHeat(temperature, false, 3))
        .find((order) => order.type === 'radiators');
    expect(pendingOrder(800)).toBeUndefined();
    expect(pendingOrder(350)).toEqual({ type: 'radiators', deployed: false });
  });

  it('raises its shields in a fight only against weapons they counter, and lowers them after', () => {
    /** The shields order the computer in red gives at a range against blue's design. */
    const shieldsOrder = (blue: string, red: string, at: number) => {
      const setup = duelSetup(archetypeDesign(blue), archetypeDesign(red), at);
      return createComputerCaptain(redOf(setup))
        .decide(createBattle(setup).observe('red'))
        .find((order) => order.type === 'shields');
    };
    // Ships start with their shields raised. Out of reach the Ward lowers its magnetic shield.
    expect(shieldsOrder('torch', 'ward', 300_000 * KM)).toEqual({ type: 'shields', raised: false });
    expect(shieldsOrder('torch', 'ward', 1_000 * KM)).toBeUndefined();
    // A magnetic shield is no use against a laser, so it stays down even in the fight.
    expect(shieldsOrder('lance', 'ward', 1_000 * KM)).toEqual({ type: 'shields', raised: false });
    // Coolant shields are, so the Rime keeps them up while lasers can reach it.
    expect(shieldsOrder('lance', 'rime', 1_000 * KM)).toBeUndefined();
    expect(shieldsOrder('torch', 'rime', 1_000 * KM)).toEqual({ type: 'shields', raised: false });

    // Lowered out of reach, it raises them again as the enemy closes, ranked above the drive.
    const setup = duelSetup(archetypeDesign('torch'), archetypeDesign('ward'), 1_000 * KM);
    const battle = createBattle(setup);
    battle.giveOrder('red', { type: 'shields', raised: false });
    battle.giveOrder('red', {
      type: 'power',
      priorities: ['drive', 'weapons', 'capacitors', 'shields'],
    });
    const orders = createComputerCaptain(redOf(setup)).decide(battle.observe('red'));
    expect(orders).toContainEqual({ type: 'shields', raised: true });
    expect(orders.find((order) => order.type === 'power')).toEqual({
      type: 'power',
      priorities: ['weapons', 'shields', 'drive', 'capacitors'],
    });
  });

  it('fights on once adrift, and never orders a withdrawal it cannot make', () => {
    // Red holds back more delta-v than it has, so with a drive it would withdraw at once.
    const red: Design = { ...armedTestDesign(), reserve: 1e9 };
    // Red faces away from blue, so blue's beam burns into its engine section.
    const setup = duelSetup(armedTestDesign(), red, 20_000 * KM, IDENTITY);
    const battle = createBattle(setup);
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    while (!battle.observe('red').ownShip.adrift) {
      if (battle.outcome || battle.time > HOUR) throw new Error('Red never went adrift');
      battle.advance(1);
    }
    const orders = createComputerCaptain(redOf(setup)).decide(battle.observe('red'));
    expect(orders.map((order) => order.type)).not.toContain('withdraw');
    expect(orders).toContainEqual(
      expect.objectContaining({ type: 'weapons', target: 'blue', mode: 'fire-freely' }),
    );
    for (const order of orders) battle.giveOrder('red', order);
  });

  it('closes in when nothing has happened for a while', () => {
    // With a drive of a newton neither ship gets anywhere, so Bastion cannot reach its standoff
    // range.
    const stuck = (id: string): Design =>
      withComponent(archetypeDesign(id), 'drive', { thrust: 1 });
    const setup = duelSetup(stuck('lance'), stuck('bastion'), 250_000 * KM);
    const battle = runBattle(
      { ...setup, sides: setup.sides.map((side) => ({ ...side, commander: 'computer' })) },
      { maxTime: 60 },
    );
    expect(battle.observe('red').ownShip.manoeuvre?.goal).toBe('hold');
    battle.advance(HOUR);
    const order = battle.observe('red').ownShip.manoeuvre;
    expect(order?.goal).toBe('close');
    expect(order?.range).toBeLessThan(LANCE_REACH);
  });
});

/** The test laser at a quarter of its power, reaching half as far: about 74,000 km. */
const LIGHT_LASER = { ...TEST_LASER, beamPower: 100e6 };

/**
 * A test frigate with a ranged weapon and a close-in one, as the standard armament pairs them:
 * the light laser and `closeIn`, amidships with a magazine of slugs, out of the way of fire from
 * ahead, behind `nose` m of ablative armour on its forward section. Its sensor makes out an
 * enemy's mounts from as far as its laser reaches.
 */
const mixedTestDesign = (closeIn: MountedComponentDesign, nose = 0): Design => {
  const design = withComponent(testDesign(), 'sensor', { aperture: 4, wavelength: 50e-9 });
  const middle = design.sections.find((section) => section.kind === 'middle');
  return withSection(
    withSection(design, 'forward', { armour: { type: 'ablative', thickness: nose } }),
    'middle',
    {
      components: [...(middle?.components ?? []), testMagazine(600)],
      mounts: [...(middle?.mounts ?? []), LIGHT_LASER, closeIn],
    },
  );
};

describe('computer captain with a ranged and a close-in weapon', () => {
  /**
   * Red, 40,000 km from an idle player in the same kind of ship unless given another, so it
   * cannot outrange it, and drawing away from it at 100 m/s, as after a firing pass; its nose is
   * towards the player unless given another orientation.
   */
  const drawingApart = (
    red: Design,
    orientation?: Quat,
    blue = mixedTestDesign(TEST_KINETIC_GUN),
  ): BattleSetup => {
    const setup = duelSetup(blue, red, 40_000 * KM, orientation);
    const [first, second] = setup.scenario.starts;
    if (!first || !second) throw new Error('No starts');
    return {
      ...setup,
      scenario: {
        ...setup.scenario,
        starts: [first, { ...second, velocity: { x: 100, y: 0, z: 0 } }],
      },
    };
  };

  it.each([
    [
      'kinetic gun',
      TEST_KINETIC_GUN,
      (e: BattleEvent) => e.type === 'impact' && e.munition === 'slug',
    ],
    [
      'charged particle beam',
      TEST_CHARGED_BEAM,
      (e: BattleEvent) => e.type === 'hit' && e.attack === 'charged-particle',
    ],
  ] as const)(
    'makes firing passes on an enemy it cannot outrange, bringing its %s to bear',
    (_, closeIn, landed) => {
      // Two of the same ship, the computer commanding both, well inside their lasers' reach.
      const design = mixedTestDesign(closeIn, 0.3);
      const setup = duelSetup(design, design, 40_000 * KM);
      const battle = withComputerCaptains(
        createBattle({
          ...setup,
          sides: setup.sides.map((side) => ({ ...side, commander: 'computer' as const })),
        }),
      );
      battle.advance(10);
      const red = battle.observe('red').ownShip;
      // Its laser reaches too far for a short-ranged ship, and no further than its enemy's.
      expect(red.weapons.lasers[0]?.effectiveRange).toBeGreaterThan(60_000 * KM);
      // Rather than settle at 0.3 of that, 22,000 km, where only its laser bears, it builds
      // speed straight at the enemy for a pass.
      expect(red.manoeuvre).toBeNull();
      expect(red.attitude?.mode).toBe('direction');
      const events: BattleEvent[] = [];
      while (!events.some(landed)) {
        if (battle.time > 12 * HOUR || battle.outcome) throw new Error('It never came to bear');
        events.push(...battle.advance(60));
      }
      expect(events.filter(landed).length).toBeGreaterThan(0);
    },
    60_000, // Simulates hours of battle; takes a few seconds.
  );

  it('out of firing passes, settles to fight on with its laser rather than withdraw', () => {
    // Blue, idle, carries the same laser, so red cannot outrange it. The ships start drawing
    // apart, as after a pass, and red has too little delta-v above its reserve for another.
    const blue = mixedTestDesign(TEST_KINETIC_GUN);
    /** A design holding back all its delta-v but 50 m/s. */
    const spent = (design: Design): Design => ({
      ...design,
      reserve: createBattle(drawingApart(design)).observe('red').ownShip.deltaV - 50,
    });
    // With delta-v to spare it turns back for a pass.
    const fresh = withComputerCaptains(createBattle(drawingApart(blue)));
    fresh.advance(10);
    expect(fresh.observe('red').ownShip.manoeuvre).toBeNull();
    expect(fresh.observe('red').ownShip.attitude?.mode).toBe('direction');

    const battle = withComputerCaptains(createBattle(drawingApart(spent(blue))));
    const events = battle.advance(10);
    const red = battle.observe('red').ownShip;
    expect(red.deltaV).toBeGreaterThan(red.reserve);
    expect(red.withdrawing).toBe(false);
    expect(events.some((e) => e.type === 'withdrawal')).toBe(false);
    expect(red.manoeuvre?.goal).toBe('close');
    const reach = red.weapons.lasers[0]?.effectiveRange ?? 0;
    expect(red.manoeuvre?.range).toBeCloseTo(0.3 * reach, -3);

    // With only the gun, it has nothing to fight with from there, and withdraws as before.
    const gunOnly = withSection(blue, 'middle', {
      mounts: (blue.sections.find((s) => s.kind === 'middle')?.mounts ?? []).filter(
        (mount) => mount.type !== 'laser',
      ),
    });
    const short = withComputerCaptains(createBattle(drawingApart(spent(gunOnly))));
    expect(short.advance(10).find((e) => e.type === 'withdrawal')).toMatchObject({
      side: 'red',
      reason: 'no-pass',
    });
  });

  it('past the enemy and unable to turn back for another pass, withdraws', () => {
    // Red has the delta-v for another pass, but faces away from the enemy and its thrusters
    // cannot turn it round. Its enemy's laser is behind armour and a slab of the hull, so the
    // battle lasts.
    const red = withComponent(mixedTestDesign(TEST_KINETIC_GUN), 'thrusters', { torque: 0 });
    const blue = armouredAllOver(withSection(testDesign(), 'engine', { mounts: [LIGHT_LASER] }));
    const battle = withComputerCaptains(createBattle(drawingApart(red, IDENTITY, blue)));
    const events = [...battle.advance(20 * 60)];
    expect(battle.observe('red').ownShip.turnRoundTime).toBe(Infinity);
    // It gives itself half an hour to bring its opening speed down...
    expect(battle.observe('red').ownShip.withdrawing).toBe(false);
    events.push(...battle.advance(15 * 60));
    // ...then leaves rather than drift on out of the battle for good.
    expect(events.find((e) => e.type === 'withdrawal')).toMatchObject({
      side: 'red',
      reason: 'no-pass',
    });
  });
});

describe('two computer captains', () => {
  it('replay a battle from its seed with an identical event log', () => {
    const setup = { ...computerDuel('bastion', 'lance', 140_000 * KM), seed: 99, timeLimit: HOUR };
    const eventLog = () => {
      const battle = withComputerCaptains(createBattle(setup));
      const events: BattleEvent[] = [];
      while (!battle.outcome) events.push(...battle.step());
      return events;
    };
    const first = eventLog();
    expect(first.filter((e) => e.type === 'hit').length).toBeGreaterThan(0);
    expect(first.at(-1)?.type).toBe('battle-ended');
    expect(eventLog()).toStrictEqual(first);
  }, 60_000); // Simulates hours of battle; takes up to about 14 s under full-suite load.

  it('fight the same battle every time from the same seed', () => {
    // Close enough that both lasers burn armour from the start, keeping the battle short.
    const setup = computerDuel('bastion', 'lance', 60_000 * KM);
    const first = runBattle(setup, { maxTime: 6 * HOUR });
    const second = runBattle(setup, { maxTime: 6 * HOUR });
    expectDecided(first);
    expect(second.outcome).toStrictEqual(first.outcome);
    expect(second.observe('blue')).toStrictEqual(first.observe('blue'));
  }, 20_000);
});

describe('a computer captain holding its shots', () => {
  const REACH = effectiveRange(TEST_LASER);
  /** The weapons order of blue's captain, the enemy `range` away and closing at `speed`. */
  const ordered = (range: number, speed: number, skill: CaptainSkill = 'medium') => {
    const setup = duelSetup(armedTestDesign(), testDesign(), range);
    const [blueStart, redStart] = setup.scenario.starts;
    const blue = setup.sides.find((side) => side.id === 'blue');
    if (!blueStart || !redStart || !blue) throw new Error('No starts');
    const battle = createBattle({
      ...setup,
      scenario: {
        ...setup.scenario,
        starts: [blueStart, { ...redStart, velocity: vec3(-speed, 0, 0) }],
      },
    });
    const orders = createComputerCaptain({ ...blue, skill }).decide(battle.observe('blue'));
    return orders.find((order) => order.type === 'weapons');
  };

  const FULL = fullStrengthRange(TEST_LASER);

  /** Hours of charging until the ships pass, and until the enemy is within full strength. */
  const hours = (range: number, speed: number) => ({
    pass: range / speed / SHOT_CHARGE_TIME,
    wait: (range - FULL) / speed / SHOT_CHARGE_TIME,
  });

  it('holds them for full strength while the wait costs it no shot before the ships pass', () => {
    // At 40 km/s the ships pass in under an hour: it has this one shot either way.
    expect(hours(0.7 * REACH, 40e3).pass).toBeLessThan(1);
    expect(ordered(0.7 * REACH, 40e3)).toMatchObject({ mode: 'fire-freely', holdShots: true });
  });

  it('fires now when holding would leave it one shot fewer before the ships pass', () => {
    // At 20 km/s the ships pass in 1.4 hours: fired now, it charges another in time; held for
    // the 0.6 of an hour until full strength, it does not.
    const { pass, wait } = hours(0.7 * REACH, 20e3);
    expect(pass).toBeGreaterThan(1);
    expect(pass - wait).toBeLessThan(1);
    expect(ordered(0.7 * REACH, 20e3)).toMatchObject({ holdShots: false });
  });

  it('fires at once at an enemy that is not getting closer, or is within full strength', () => {
    expect(ordered(0.7 * REACH, 0)).toMatchObject({ holdShots: false });
    expect(ordered(0.7 * REACH, -20e3)).toMatchObject({ holdShots: false });
    expect(FULL).toBeGreaterThan(0.3 * REACH);
    expect(ordered(0.3 * REACH, 40e3)).toMatchObject({ holdShots: false });
  });

  it('does not hold them at low skill', () => {
    expect(ordered(0.7 * REACH, 40e3, 'low')).toMatchObject({ holdShots: false });
  });
});
