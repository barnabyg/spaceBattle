// PROTOTYPE, throwaway: fights the hand-made design pairings and writes one line of JSON for each
// to the file named by PROTO_OUT. Skipped unless PROTO_OUT is set, so it never runs in `npm test`.
// PROTO_PART="i/n" fights only every nth pairing, so several processes can share the work.
// See src/sim/chargedShotPrototype.ts for the settings it sweeps.
import { appendFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { createBattle } from '../sim/battle';
import { CHARGED_SHOT, shotsFired } from '../sim/chargedShotPrototype';
import { withComputerCaptains } from '../sim/command';
import { batchBattleSeed, DEFAULT_TIME_LIMIT } from './batch';
import { freeBattleBatch } from './freeBattle';
import { HAND_MADE_PAIRS } from './testing';

const out = process.env.PROTO_OUT;
const [part, parts] = (process.env.PROTO_PART ?? '0/1').split('/').map(Number);
const scenarioId = process.env.PROTO_SCENARIO ?? 'head-on';
const seed = Number(process.env.PROTO_SEED ?? 1);
const only = process.env.PROTO_ONLY?.split(',');
const trace = process.env.PROTO_TRACE;
// The prototype is off under Vitest by default; this runner fights with it on unless told not to.
if (out) CHARGED_SHOT.enabled = Number(process.env.PROTO_CHARGED ?? 1) !== 0;

const pairs = HAND_MADE_PAIRS.filter(([blue, red]) => blue !== red)
  .filter(([blue, red]) => !only || only.includes(`${blue}/${red}`))
  .filter((_, i) => i % (parts ?? 1) === (part ?? 0));

describe.skipIf(!out)('PROTOTYPE charged shots: hand-made pairings', () => {
  it.each(pairs)('%s against %s', { timeout: 3_600_000 }, (blue, red) => {
    const batch = freeBattleBatch(
      {
        sides: [
          { designId: blue, commander: 'computer' },
          { designId: red, commander: 'computer' },
        ],
        scenarioId,
      },
      { battles: 1, seed, timeLimit: DEFAULT_TIME_LIMIT },
    );
    shotsFired.clear();
    const battle = withComputerCaptains(
      createBattle({
        seed: batchBattleSeed(batch.seed, 0),
        scenario: batch.scenario,
        sides: batch.sides.map((side) => ({ ...side, commander: 'computer' })),
        timeLimit: batch.timeLimit,
      }),
    );
    let firstShot: number | null = null;
    // PROTO_TRACE: each shot as it first lands, and the target's armour and structure (per cent,
    // forward/middle/engine) before it and fifteen seconds after.
    const state = (side: 'blue' | 'red') =>
      battle
        .observe(side)
        .ownShip.sections.map(
          (s) =>
            `${s.armour.thickness > 0 ? Math.round((100 * s.armour.remaining) / s.armour.thickness) : 0}/${Math.round(100 * s.structure)}`,
        )
        .join(' ');
    const mountsOf = (side: 'blue' | 'red') =>
      battle
        .observe(side)
        .ownShip.sections.flatMap((s) => s.mounts.map((m) => Math.round(100 * m.integrity)))
        .join(',');
    const pending: { due: number; line: string; target: 'blue' | 'red' }[] = [];
    const lastHit = new Map<string, number>();
    while (!battle.outcome) {
      const events = battle.step();
      if (firstShot === null && shotsFired.size > 0) firstShot = battle.time;
      if (!trace) continue;
      for (const event of events) {
        if (event.type !== 'hit' || event.attack === 'charged-particle') continue;
        const since = battle.time - (lastHit.get(event.attacker) ?? -Infinity);
        lastHit.set(event.attacker, battle.time);
        if (since < 60) continue;
        const target = event.target as 'blue' | 'red';
        pending.push({
          due: battle.time + 15,
          target,
          line: `${blue}/${red} t=${(battle.time / 3_600).toFixed(2)}h ${event.attacker} ${event.attack} at ${Math.round(event.range / 1e6)} Mm on ${event.section}${event.mount === null ? '' : `/m${String(event.mount)}`} ${(event.intensity / 1e6).toFixed(0)} MW/m2 spot ${event.spotRadius.toFixed(0)} m, ${(event.power / 1e9).toFixed(1)} GW landing | armour/structure ${state(target)} mounts ${mountsOf(target)}`,
        });
      }
      for (const shot of pending.filter((p) => p.due <= battle.time)) {
        appendFileSync(
          trace,
          `${shot.line} -> ${state(shot.target)} mounts ${mountsOf(shot.target)}\n`,
        );
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        if ((pending[i]?.due ?? 0) <= battle.time) pending.splice(i, 1);
      }
    }
    const { outcome } = battle;
    const lossOf = (side: string) => {
      const loss = outcome.sides.find((s) => s.side === side)?.loss;
      return loss ? ('cause' in loss ? `${loss.result}:${loss.cause}` : loss.result) : null;
    };
    const armourOf = (side: 'blue' | 'red') =>
      battle
        .observe(side)
        .ownShip.sections.map((s) =>
          s.armour.thickness > 0 ? Math.round((100 * s.armour.remaining) / s.armour.thickness) : 0,
        );
    appendFileSync(
      out ?? '',
      `${JSON.stringify({
        blue,
        red,
        scenarioId,
        seed,
        charged: CHARGED_SHOT.enabled,
        winner: outcome.winner === 'blue' ? blue : outcome.winner === 'red' ? red : null,
        hours: Math.round((outcome.time / 3_600) * 100) / 100,
        blueLoss: lossOf('blue'),
        redLoss: lossOf('red'),
        blueShots: shotsFired.get('blue') ?? 0,
        redShots: shotsFired.get('red') ?? 0,
        firstShotHours: firstShot === null ? null : Math.round((firstShot / 3_600) * 100) / 100,
        blueArmour: armourOf('blue'),
        redArmour: armourOf('red'),
      })}\n`,
    );
  });
});
