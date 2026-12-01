import { describe, expect, it } from 'vitest';
import { runBatch } from './batch';
import { freeBattleBatch } from './freeBattle';

describe('test mode batch runs between captains of different skill', () => {
  it('see a high-skill captain beat a low-skill captain in identical designs more often than not', () => {
    // Head-on, so neither side starts better placed; each skill takes each side in turn. The
    // high-skill captain makes firing passes rather than brake, engine section to the enemy,
    // inside its enemy's reach. Both get the same shots in on the way, the low-skill one into
    // the other's nose and the high-skill one into its enemy's engine section; the pass that
    // follows is fought with kinetic guns at point blank, where either reactor may go first, so
    // the better captain wins a majority rather than nearly every time.
    let high = 0;
    let low = 0;
    for (const [blue, red] of [
      ['high', 'low'],
      ['low', 'high'],
    ] as const) {
      const summary = runBatch(
        freeBattleBatch(
          {
            sides: [
              { designId: 'lance', commander: 'computer', skill: blue },
              { designId: 'lance', commander: 'computer', skill: red },
            ],
            scenarioId: 'head-on',
          },
          { battles: 10, seed: 5, timeLimit: 12 * 3_600 },
        ),
      );
      const [first, second] = summary.sides.map((side) => side.wins);
      high += (blue === 'high' ? first : second) ?? 0;
      low += (blue === 'high' ? second : first) ?? 0;
    }
    expect(high + low).toBe(20);
    expect(high).toBeGreaterThanOrEqual(12);
  }, 300_000); // Simulates three days of battles; takes about a minute under full-suite load.
});
