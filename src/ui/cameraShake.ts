import * as THREE from 'three';

/** How long a full jolt takes to settle, real s. */
const SETTLE_TIME = 0.7;
/** At its hardest, a jolt moves the camera this share of its distance from what it looks at. */
const REACH = 0.025;
/** Three unrelated rates, rad/s, so the camera shudders rather than swings to and fro. */
const RATES = [47, 61, 53] as const;
const PHASES = [0.4, 2.1, 4.3] as const;

/** Whether the player's system asks pages to keep motion down. */
const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * How hard an impact of `energy` J jolts the ship, 0–1: a slug of a megajoule barely, one of ten
 * gigajoules or more fully. Grows with the order of magnitude, as the eye judges a blow.
 */
export const joltOfImpact = (energy: number): number =>
  Math.min(1, Math.max(0.1, (Math.log10(Math.max(1, energy)) - 5.5) / 4.5));

/**
 * The own ship's camera jolting as the ship is struck. Each jolt starts hard and dies away over
 * under a second of real time, whatever the time compression; a harder one replaces a softer one
 * still dying away. Nothing moves when the player asks for reduced motion.
 */
export const createCameraShake = (
  clock: () => number = () => performance.now() / 1000,
  reducedMotion: () => boolean = prefersReducedMotion,
) => {
  let start = -Infinity;
  let strength = 0;
  /** How hard it shakes now, 0–1. */
  const amplitude = (now: number) => {
    const age = now - start;
    return age >= 0 && age < SETTLE_TIME ? strength * (1 - age / SETTLE_TIME) ** 2 : 0;
  };
  return {
    /** Jolts the ship by `jolt`, 0–1. */
    kick(jolt: number) {
      if (reducedMotion()) return;
      const now = clock();
      if (jolt <= amplitude(now)) return;
      start = now;
      strength = Math.min(1, jolt);
    },
    /**
     * Where to move a camera `distance` m from what it looks at, now, written into `target`: to
     * add before drawing and take away after, so the player's own view is left as it was.
     */
    offset(distance: number, target = new THREE.Vector3()): THREE.Vector3 {
      const now = clock();
      const size = amplitude(now) * REACH * distance;
      if (size === 0) return target.set(0, 0, 0);
      const age = now - start;
      return target.set(
        size * Math.sin(RATES[0] * age + PHASES[0]),
        size * Math.sin(RATES[1] * age + PHASES[1]),
        size * Math.sin(RATES[2] * age + PHASES[2]),
      );
    },
  };
};
