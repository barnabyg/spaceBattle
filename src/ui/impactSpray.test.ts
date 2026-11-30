import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ImpactLanding } from '../sim/observation';
import { vec3, type Vec3 } from '../sim/vector';
import { createImpactSpray } from './impactSpray';

const impact = (energy = 1e8, point: Vec3 = vec3(40, 0, 0)): ImpactLanding => ({ point, energy });

/** A spray on a clock the test sets. */
const withClock = () => {
  let now = 0;
  const spray = createImpactSpray(() => now);
  return {
    spray,
    at: (time: number) => {
      now = time;
    },
  };
};

/** Each spark's streak as the spray draws it, head last: [tail, head] in the ship's body frame. */
const streaks = (spray: ReturnType<typeof createImpactSpray>) => {
  const position = spray.element.geometry.getAttribute('position');
  const drawn = spray.element.geometry.drawRange.count;
  const result: [THREE.Vector3, THREE.Vector3][] = [];
  for (let i = 0; i < drawn; i += 2)
    result.push([
      new THREE.Vector3().fromBufferAttribute(position, i),
      new THREE.Vector3().fromBufferAttribute(position, i + 1),
    ]);
  return result;
};

describe('impact spray', () => {
  it('throws sparks once for each new impact, however many frames show it', () => {
    const { spray } = withClock();
    const hit = impact();
    expect(spray.update([hit])).toEqual([hit]);
    const thrown = spray.count();
    expect(thrown).toBeGreaterThan(0);
    expect(spray.update([hit])).toEqual([]);
    expect(spray.count()).toBe(thrown);
    const next = impact();
    expect(spray.update([next])).toEqual([next]);
    expect(spray.count()).toBe(2 * thrown);
  });

  it('throws more sparks for a more energetic impact', () => {
    const weak = withClock();
    weak.spray.update([impact(1e6)]);
    const strong = withClock();
    strong.spray.update([impact(1e10)]);
    expect(strong.spray.count()).toBeGreaterThan(weak.spray.count());
  });

  it('flies its sparks out from the impact point in straight lines, away from the hull', () => {
    const { spray, at } = withClock();
    const from = new THREE.Vector3(40, 0, 0);
    spray.update([impact(1e8, vec3(40, 0, 0))]);
    at(0.2);
    spray.update([]);
    const early = streaks(spray).map(([, head]) => head.clone());
    at(0.4);
    spray.update([]);
    const late = streaks(spray).map(([, head]) => head);
    expect(late).toHaveLength(early.length);
    late.forEach((head, i) => {
      const was = early[i] ?? new THREE.Vector3();
      // Outward: the nose is at +x, so every spark heads forward of where it struck.
      expect(head.x).toBeGreaterThan(was.x);
      // Straight and steady: twice the time, twice as far.
      expect(head.distanceTo(from)).toBeCloseTo(2 * was.distanceTo(from), 5);
    });
  });

  it('cools from white-hot to dull red as it fades', () => {
    const { spray, at } = withClock();
    spray.update([impact()]);
    const colour = spray.element.geometry.getAttribute('color');
    const head = () => new THREE.Color().fromBufferAttribute(colour, 1);
    at(0.02);
    spray.update([]);
    const hot = head();
    at(0.6);
    spray.update([]);
    const cooler = head();
    expect(hot.b / hot.r).toBeGreaterThan(cooler.b / cooler.r);
    expect(hot.r).toBeGreaterThan(cooler.r);
  });

  it('is gone within a second and a half', () => {
    const { spray, at } = withClock();
    spray.update([impact(1e12)]);
    at(1.5);
    spray.update([]);
    expect(spray.count()).toBe(0);
    expect(spray.element.geometry.drawRange.count).toBe(0);
    spray.dispose();
  });
});
