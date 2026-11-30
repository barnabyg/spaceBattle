import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCameraShake, joltOfImpact } from './cameraShake';

/** A shake on a clock the test sets, and how far it moves a camera 100 m out over a moment. */
const withClock = (reducedMotion = false) => {
  let now = 0;
  const shake = createCameraShake(
    () => now,
    () => reducedMotion,
  );
  const largest = (from: number, to: number) => {
    let most = 0;
    for (let t = from; t <= to; t += 0.005) {
      now = t;
      most = Math.max(most, shake.offset(100).length());
    }
    return most;
  };
  return {
    shake,
    largest,
    at: (time: number) => {
      now = time;
    },
  };
};

describe('camera shake', () => {
  it('stays still until jolted', () => {
    const { largest } = withClock();
    expect(largest(0, 1)).toBe(0);
  });

  it('shakes after a jolt, then settles exactly back within a second', () => {
    const { shake, largest, at } = withClock();
    at(10);
    shake.kick(1);
    expect(largest(10, 10.2)).toBeGreaterThan(0.5);
    expect(largest(10.2, 10.4)).toBeLessThan(largest(10, 10.2));
    at(11);
    expect(shake.offset(100)).toEqual(new THREE.Vector3(0, 0, 0));
  });

  it('shakes harder for a harder jolt, and in proportion to how far out the camera is', () => {
    const soft = withClock();
    soft.shake.kick(0.2);
    const hard = withClock();
    hard.shake.kick(1);
    expect(hard.largest(0, 0.3)).toBeGreaterThan(2 * soft.largest(0, 0.3));
    const near = withClock();
    near.shake.kick(1);
    near.at(0.05);
    const far = withClock();
    far.shake.kick(1);
    far.at(0.05);
    expect(far.shake.offset(400).length()).toBeCloseTo(4 * near.shake.offset(100).length());
  });

  it('keeps the harder jolt when a softer one lands during it', () => {
    const once = withClock();
    once.shake.kick(1);
    const twice = withClock();
    twice.shake.kick(1);
    twice.shake.kick(0.1);
    expect(twice.largest(0, 0.3)).toBeCloseTo(once.largest(0, 0.3));
  });

  it('does not shake when the player asks for reduced motion', () => {
    const { shake, largest } = withClock(true);
    shake.kick(1);
    expect(largest(0, 1)).toBe(0);
  });

  it('jolts harder for a more energetic impact, never more than fully', () => {
    expect(joltOfImpact(1e6)).toBeGreaterThan(0);
    expect(joltOfImpact(1e8)).toBeGreaterThan(joltOfImpact(1e6));
    expect(joltOfImpact(1e10)).toBeGreaterThan(joltOfImpact(1e8));
    expect(joltOfImpact(1e14)).toBe(1);
  });
});
