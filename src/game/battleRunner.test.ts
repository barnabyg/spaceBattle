import { describe, expect, it } from 'vitest';
import { handMadeDesign } from '../data/designs';
import { createBattle, type Battle, type BattleEvent, type BattleSetup } from '../sim/battle';
import { IDENTITY } from '../sim/quaternion';
import {
  antiMissileTestDesign,
  armedTestDesign,
  armouredAllOver,
  defendedTestDesign,
  duelSetup,
  launchingTestDesign,
  roundsMagazine,
  TEST_ANTI_MISSILE_MISSILE,
  TEST_CHARGED_BEAM,
  TEST_KINETIC_GUN,
  TEST_POINT_DEFENCE,
  testMagazine,
  withSection,
  TEST_NUCLEAR_MISSILE,
  testDesign,
  testSetup,
  testSides,
  withForwardWeapon,
} from '../sim/testing';
import {
  createBattleRunner,
  TEST_TIME_COMPRESSIONS,
  TIME_COMPRESSIONS,
  type TimeCompression,
} from './battleRunner';

const runner = () => createBattleRunner(createBattle(testSetup()));

/** A setup with both sides left to idle players, so no computer captain gives orders. */
const idle = (setup: BattleSetup): BattleSetup => ({
  ...setup,
  sides: setup.sides.map((side) => ({ ...side, commander: 'player' })),
});

/** Blue is the player's side in `testSetup`; red is the computer's. */
const majorEvents: readonly BattleEvent[] = [
  { type: 'armour-breached', time: 0.1, side: 'blue', section: 'forward' },
  { type: 'structural-failure', time: 0.1, side: 'blue', section: 'engine' },
  { type: 'withdrawal', time: 0.1, side: 'red', reason: 'reserve' },
  { type: 'disarmed', time: 0.1, side: 'blue' },
  { type: 'adrift', time: 0.1, side: 'blue' },
  { type: 'adrift', time: 0.1, side: 'red' },
  {
    type: 'battle-ended',
    time: 0.1,
    outcome: { time: 0.1, winner: null, sides: [] },
  },
  {
    type: 'magazine-explosion',
    time: 0.1,
    side: 'red',
    section: 'middle',
    index: 0,
    warheads: 1,
    energy: 1e12,
  },
];

/** Damage to the computer's red ship: the player's blue captain need not respond. */
const enemyDamage: readonly BattleEvent[] = [
  { type: 'armour-breached', time: 0.1, side: 'red', section: 'forward' },
  {
    type: 'component-lost',
    time: 0.1,
    side: 'red',
    section: 'middle',
    mounted: true,
    index: 0,
    component: 'radiator',
  },
  { type: 'structural-failure', time: 0.1, side: 'red', section: 'engine' },
];

/** A runner whose battle reports `event` on every step. */
const scriptedRunner = (event: BattleEvent, setup = testSetup()) => {
  const real = createBattle(setup);
  return createBattleRunner({ ...real, step: () => [event] });
};

/** Both sides left to players, so the computer neither launches nor dodges. */
const playersOnly = (setup: BattleSetup): BattleSetup => ({
  ...setup,
  sides: setup.sides.map((side) => ({ ...side, commander: 'player' })),
});

describe('battle runner', () => {
  it.each(enemyDamage)('keeps time compression when the enemy suffers $type', (event) => {
    const r = scriptedRunner(event);
    r.setTimeCompression(1000);
    expect(r.update(0.1)).toHaveLength(1000);
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
  });

  it('drops to real time for damage to any ship when the computer commands every side', () => {
    const [event] = enemyDamage;
    if (!event) throw new Error('No enemy damage event');
    const setup = testSetup();
    const r = scriptedRunner(event, {
      ...setup,
      sides: setup.sides.map((side) => ({ ...side, commander: 'computer' })),
    });
    r.setTimeCompression(1000);
    expect(r.update(0.1)).toEqual([event]);
    expect(r.timeCompression).toBe(1);
    expect(r.slowdownEvent).toEqual(event);
  });

  it('drops to real time when an enemy salvo opens, but not for each further missile in it', () => {
    const battle = createBattle(
      playersOnly(duelSetup(testDesign(), launchingTestDesign(2), 10_000e3)),
    );
    const r = createBattleRunner(battle);
    battle.giveOrder('red', { type: 'launch', target: 'blue', missiles: 2 });
    r.setTimeCompression(1000);
    const first = r.update(0.25);
    expect(first.filter((e) => e.type === 'launch')).toHaveLength(1);
    expect(r.timeCompression).toBe(1);
    expect(r.slowdownEvent).toMatchObject({ type: 'launch', attacker: 'red', target: 'blue' });
    r.setTimeCompression(1000);
    const later: BattleEvent[] = [];
    for (let i = 0; i < 20 && !later.some((e) => e.type === 'launch'); i++) {
      later.push(...r.update(0.25));
    }
    expect(later.some((e) => e.type === 'launch')).toBe(true);
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
  });

  it.each(majorEvents)(
    'records a slowdown for $type, preserves it at 1× and clears it on speed selection',
    (event) => {
      const real = createBattle(testSetup());
      let nextEvent = event;
      const scripted: Battle = { ...real, step: () => [nextEvent] };
      const r = createBattleRunner(scripted);
      r.update(0.1);
      expect(r.slowdownEvent).toBeNull();
      r.setTimeCompression(1000);
      expect(r.update(0.1)).toEqual([event]);
      expect(r.timeCompression).toBe(1);
      expect(r.slowdownEvent).toEqual(event);
      r.togglePause();
      expect(r.slowdownEvent).toEqual(event);
      r.togglePause();
      nextEvent = { type: 'armour-breached', time: 0.2, side: 'red', section: 'middle' };
      r.update(0.1);
      expect(r.slowdownEvent).toEqual(event);
      r.faster();
      expect(r.slowdownEvent).toBeNull();
      nextEvent = event;
      r.update(0.1);
      expect(r.slowdownEvent).toEqual(event);
      r.slower();
      expect(r.slowdownEvent).toBeNull();
    },
  );
  it('runs simulated time at real time by default', () => {
    const r = runner();
    for (let i = 0; i < 10; i++) r.update(0.1);
    expect(r.battle.time).toBeCloseTo(1);
  });

  it('stops the battle while paused', () => {
    const r = runner();
    r.togglePause();
    r.update(0.2);
    expect(r.battle.time).toBe(0);
    r.togglePause();
    r.update(0.2);
    expect(r.battle.time).toBeCloseTo(0.2);
  });

  it('offers 1x, 10x, 100x, 500x and 1000x', () => {
    expect(runner().compressions).toEqual([1, 10, 100, 500, 1000]);
    expect(runner().compressions).toEqual(TIME_COMPRESSIONS);
  });

  it('sets a time compression directly', () => {
    const r = runner();
    r.setTimeCompression(500);
    expect(r.timeCompression).toBe(500);
    r.update(0.1);
    expect(r.battle.time).toBeCloseTo(50);
    r.setTimeCompression(1000);
    r.update(0.1);
    expect(r.battle.time).toBeCloseTo(150);
  });

  it('steps to the next and previous time compression offered', () => {
    const r = runner();
    const seen: TimeCompression[] = [];
    TIME_COMPRESSIONS.forEach(() => {
      r.faster();
      seen.push(r.timeCompression);
    });
    expect(seen).toEqual([10, 100, 500, 1000, 1000]);
    r.slower();
    expect(r.timeCompression).toBe(500);
    r.setTimeCompression(10);
    r.slower();
    expect(r.timeCompression).toBe(1);
  });

  it('keeps the time compression while paused, and resumes at it', () => {
    const r = runner();
    r.setTimeCompression(100);
    r.togglePause();
    expect(r.timeCompression).toBe(100);
    r.update(0.1);
    expect(r.battle.time).toBe(0);
    r.togglePause();
    r.update(0.1);
    expect(r.battle.time).toBeCloseTo(10);
  });

  it('compresses time above 1000x only in test mode', () => {
    const r = runner();
    r.setTimeCompression(10_000);
    expect(r.timeCompression).toBe(1);
    const test = createBattleRunner(createBattle(testSetup()), { testMode: true });
    expect(test.compressions).toEqual([1, 10, 100, 500, 1000, 2000, 5000, 10_000]);
    expect(test.compressions).toEqual(TEST_TIME_COMPRESSIONS);
    TEST_TIME_COMPRESSIONS.forEach(() => {
      test.faster();
    });
    expect(test.timeCompression).toBe(10_000);
    test.update(0.02);
    expect(test.battle.time).toBeCloseTo(200);
    test.setTimeCompression(1000);
    test.faster();
    expect(test.timeCompression).toBe(2000);
  });

  it('runs at most 250 s of battle in one update, however compressed', () => {
    const r = createBattleRunner(createBattle(testSetup()), { testMode: true });
    r.setTimeCompression(10_000);
    r.update(0.25);
    expect(r.battle.time).toBeCloseTo(250);
  });

  it('never goes below real time', () => {
    const r = runner();
    r.slower();
    expect(r.timeCompression).toBe(1);
  });

  it('carries fractions of a step over to the next update', () => {
    const r = runner();
    for (let i = 0; i < 60; i++) r.update(1 / 60);
    expect(r.battle.time).toBeCloseTo(1, 1);
  });

  it('keeps time compression while a charged particle beam fires its steady beam', () => {
    const battle = createBattle(
      idle(duelSetup(withForwardWeapon(TEST_CHARGED_BEAM), armouredAllOver(testDesign()), 5_000e3)),
    );
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    const events = r.update(0.1);
    expect(events.some((e) => e.type === 'hit')).toBe(true);
    expect(r.timeCompression).toBe(1000);
    expect(r.battle.time).toBeCloseTo(100);
    expect(r.slowdownEvent).toBeNull();
  });

  it("drops to real time when the player's laser fires its shot", () => {
    const battle = createBattle(duelSetup(armedTestDesign(), testDesign(), 50_000e3));
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    // One step of the battle.
    const events = r.update(0.0001);
    expect(events).toEqual([expect.objectContaining({ type: 'shot', attacker: 'blue' })]);
    expect(r.timeCompression).toBe(1);
    expect(r.slowdownEvent).toMatchObject({ type: 'shot', attacker: 'blue', target: 'red' });
    // Landing on the enemy, it does not slow the battle again.
    r.setTimeCompression(10);
    expect(r.update(0.05).some((e) => e.type === 'hit')).toBe(true);
    expect(r.timeCompression).toBe(10);
  });

  it("drops to real time when an enemy shot starts landing on the player's ship", () => {
    // Red's computer captain fires its laser's shot at once from here.
    const battle = createBattle(
      duelSetup(armouredAllOver(testDesign()), armedTestDesign(), 50_000e3),
    );
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    const events = r.update(0.1);
    // The enemy's firing did not slow the battle, as its light had yet to arrive; its landing did.
    expect(events.map((e) => e.type)).toEqual(['shot', 'hit']);
    expect(r.timeCompression).toBe(1);
    expect(r.slowdownEvent).toMatchObject({ type: 'hit', attacker: 'red', target: 'blue' });
    expect(r.battle.time).toBeLessThan(1);
  });

  it('keeps time compression when a slug hits', () => {
    // Red is left to an idle player: the computer would dodge a slug from this far off. Blue's
    // point defence keeps it armed once its one slug is spent, so that does not slow time either.
    const blue = withSection(testDesign(), 'forward', {
      components: [testMagazine(1), roundsMagazine(100)],
      mounts: [TEST_KINETIC_GUN, TEST_POINT_DEFENCE],
    });
    const setup = duelSetup(blue, testDesign(), 1_000e3);
    const battle = createBattle({
      ...setup,
      sides: setup.sides.map((side) => ({ ...side, commander: 'player' })),
    });
    battle.giveOrder('blue', {
      type: 'weapons',
      target: 'red',
      mode: 'fire-freely',
      longRangeSlugs: true,
    });
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    const events = r.update(0.1);
    expect(events.some((e) => e.type === 'impact')).toBe(true);
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
    expect(r.battle.time).toBeCloseTo(100);
  });

  it('keeps time compression when a missile is launched', () => {
    const battle = createBattle(duelSetup(launchingTestDesign(1), testDesign(), 10_000e3));
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles: 1 });
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    const events = r.update(0.1);
    expect(events.map((e) => e.type)).toEqual(['launch']);
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
    expect(r.battle.time).toBeCloseTo(100);
  });

  it('drops to real time when a nuclear warhead goes off', () => {
    const battle = createBattle(
      duelSetup(launchingTestDesign(1, { missile: TEST_NUCLEAR_MISSILE }), testDesign(), 1_000e3),
    );
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles: 1 });
    const r = createBattleRunner(battle);
    r.update(0.1);
    r.setTimeCompression(1000);
    const events: BattleEvent[] = [];
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'detonation'); i++) {
      events.push(...r.update(0.25));
    }
    const detonation = events.find((e) => e.type === 'detonation');
    expect(detonation).toBeDefined();
    expect(r.timeCompression).toBe(1);
    expect(r.battle.time).toBeCloseTo(detonation?.time ?? NaN, 9);
  });

  it('keeps time compression when point defence shoots down a missile', () => {
    const battle = createBattle(
      // A missile to spare, so running out does not slow time either.
      duelSetup(launchingTestDesign(2), defendedTestDesign({ mounts: 4 }), 500e3),
    );
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles: 1 });
    const r = createBattleRunner(battle);
    r.update(0.1);
    r.setTimeCompression(1000);
    const events: BattleEvent[] = [];
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'intercept'); i++) {
      events.push(...r.update(0.25));
    }
    const intercept = events.find((e) => e.type === 'intercept');
    expect(intercept).toBeDefined();
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
  });

  it('keeps time compression when an anti-missile missile misses', () => {
    const { warhead } = TEST_ANTI_MISSILE_MISSILE;
    const antiMissile = {
      ...TEST_ANTI_MISSILE_MISSILE,
      warhead: warhead.type === 'fragmentation' ? { ...warhead, fragments: 1 } : warhead,
    };
    const battle = createBattle(
      duelSetup(launchingTestDesign(1), antiMissileTestDesign({ antiMissile }), 500e3),
    );
    battle.giveOrder('blue', { type: 'launch', target: 'red', missiles: 1 });
    battle.advance(1);
    const r = createBattleRunner(battle);
    r.setTimeCompression(1000);
    const events: BattleEvent[] = [];
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'miss'); i++) {
      events.push(...r.update(0.001));
    }
    const miss = events.find((e) => e.type === 'miss');
    expect(miss).toBeDefined();
    expect(r.timeCompression).toBe(1000);
    expect(r.slowdownEvent).toBeNull();
  });

  it('drops to real time when a component is lost', () => {
    const lost: BattleEvent = {
      type: 'component-lost',
      time: 0.1,
      side: 'blue',
      section: 'middle',
      mounted: true,
      index: 0,
      component: 'radiator',
    };
    const real = createBattle(testSetup());
    let stepsTaken = 0;
    // A battle whose 50th step loses a component.
    const scripted: Battle = {
      ...real,
      step: () => {
        stepsTaken += 1;
        real.step();
        return stepsTaken === 50 ? [lost] : [];
      },
    };
    const r = createBattleRunner(scripted);
    r.setTimeCompression(100);
    expect(r.slowdownEvent).toBeNull();
    expect(r.update(0.1)).toEqual([lost]);
    expect(r.slowdownEvent).toEqual(lost);
    expect(stepsTaken).toBe(50);
    expect(r.timeCompression).toBe(1);
    r.update(0.1);
    expect(r.slowdownEvent).toEqual(lost);
    r.setTimeCompression(100);
    expect(r.slowdownEvent).toBeNull();
  });

  it('stops when the battle ends', () => {
    const battle = createBattle(testSetup());
    const r = createBattleRunner(battle);
    r.setTimeCompression(100);
    r.update(0.1);
    const ended = battle.endBattle('blue');
    const time = battle.time;
    expect(r.update(0.1)).toEqual([]);
    expect(battle.time).toBe(time);
    expect(ended.map((e) => e.type)).toEqual(['battle-ended']);
  });

  it('drops to real time and stops at the step in which a ship loses', () => {
    // Blue's beam burns through red's unarmoured engine section and its drive. Red's low-skill
    // captain does not roll to spread it.
    const setup = duelSetup(armedTestDesign(), testDesign(), 20_000e3, IDENTITY);
    const battle = createBattle({
      ...setup,
      sides: setup.sides.map((side) =>
        side.id === 'red' ? { ...side, skill: 'low' as const } : side,
      ),
    });
    battle.giveOrder('blue', { type: 'weapons', target: 'red', mode: 'fire-freely' });
    const r = createBattleRunner(battle);
    const events: BattleEvent[] = [];
    while (!battle.outcome && battle.time < 3_600) {
      r.setTimeCompression(1000);
      events.push(...r.update(0.1));
    }
    expect(events.at(-1)?.type).toBe('battle-ended');
    expect(r.timeCompression).toBe(1);
    expect(battle.time).toBe(battle.outcome?.time);
  });

  it('lets computer captains command their sides, the same at any time compression', () => {
    const run = (compression: TimeCompression, updates: number) => {
      const sides = testSides([handMadeDesign('lance'), handMadeDesign('bastion')]);
      const r = createBattleRunner(createBattle(testSetup({ sides })));
      r.setTimeCompression(compression);
      for (let i = 0; i < updates; i++) r.update(0.1);
      return r.battle;
    };
    const realTime = run(1, 600);
    const compressed = run(100, 6);
    expect(compressed.time).toBe(realTime.time);
    // Red is the computer's: it targets blue and manoeuvres. Blue waits for the player's orders.
    const red = realTime.observe('red').ownShip;
    expect(red.weapons.target).toBe('blue');
    expect(red.manoeuvre).not.toBeNull();
    expect(realTime.observe('blue').ownShip.weapons.target).toBeNull();
    expect(compressed.observe('red')).toStrictEqual(realTime.observe('red'));
  });

  it('does not try to catch up a long gap in real time', () => {
    const r = runner();
    r.setTimeCompression(10);
    r.update(30);
    expect(r.battle.time).toBeLessThanOrEqual(2.5);
  });
});
