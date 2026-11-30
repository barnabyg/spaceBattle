import * as THREE from 'three';
import type { ImpactLanding } from '../sim/observation';
import { glowColour, glowStrength } from './armourGlow';

/** The most sparks in flight on one ship at once; impacts beyond that throw none. */
const MAX_SPARKS = 600;
/** Sparks thrown by an impact: fewest for a megajoule slug, most for a hundred gigajoules. */
const FEWEST = 8;
const MOST = 40;
/** How long a spark lasts, real s, and how fast it flies, m per real s. */
const SHORTEST_LIFE = 0.6;
const LONGEST_LIFE = 1.4;
const SLOWEST = 15;
const FASTEST = 55;
/** How far the sparks fan out from straight outward: 0 for a needle, 1 for half the sky. */
const SPREAD = 0.9;
/** A spark streaks over the distance it covers in this long, real s. */
const STREAK_TIME = 0.05;
/** A spark starts at this temperature, K, and has cooled to this one as it vanishes. */
const HOTTEST = 3_200;
const COOLEST = 800;
/** A white-hot spark is this many times brighter than the screen's white, so it blooms. */
const WHITE_HOT_GAIN = 6;
/** A streak's tail is this share as bright as its head. */
const TAIL = 0.2;

/** How many sparks an impact of `energy` J throws. */
const sparksOf = (energy: number) =>
  Math.round(Math.min(MOST, Math.max(FEWEST, 6 * (Math.log10(Math.max(1, energy)) - 5))));

interface Spark {
  readonly from: THREE.Vector3;
  /** m per real s */
  readonly velocity: THREE.Vector3;
  readonly start: number;
  readonly life: number;
}

/**
 * Molten sparks thrown off a ship where slugs and missiles strike it, in its body frame. Each new
 * impact throws a spray out of the struck point, away from the hull, more of them the more energy
 * it carried. In vacuum nothing slows or bends them: they fly straight, each a short streak, and
 * cool as black bodies from white-hot through orange to dull red as they fade, within a second
 * and a half of real time whatever the time compression.
 */
export const createImpactSpray = (clock: () => number = () => performance.now() / 1000) => {
  const positions = new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 2 * 3), 3);
  const colours = new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 2 * 3), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', colours);
  geometry.setDrawRange(0, 0);
  const element = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  element.name = 'Impact spray';
  element.frustumCulled = false;
  const sparks: Spark[] = [];
  /** Impacts already sprayed: an impact is the same object for as long as it is observed. */
  const sprayed = new WeakSet<ImpactLanding>();
  const head = new THREE.Vector3();
  const colour = new THREE.Color();

  const spray = (impact: ImpactLanding, now: number) => {
    const { x, y, z } = impact.point;
    const from = new THREE.Vector3(x, y, z);
    // Outward from the centre of mass through the struck point: back the way the hull faces.
    const out = from.lengthSq() > 1e-9 ? from.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const count = Math.min(sparksOf(impact.energy), MAX_SPARKS - sparks.length);
    for (let i = 0; i < count; i++) {
      const direction = out
        .clone()
        .add(
          new THREE.Vector3(
            Math.random() - 0.5,
            Math.random() - 0.5,
            Math.random() - 0.5,
          ).multiplyScalar(2 * SPREAD),
        );
      // Never back into the hull.
      if (direction.dot(out) < 0.1) direction.addScaledVector(out, 0.1 - direction.dot(out));
      sparks.push({
        from,
        velocity: direction
          .normalize()
          .multiplyScalar(SLOWEST + (FASTEST - SLOWEST) * Math.random()),
        start: now,
        life: SHORTEST_LIFE + (LONGEST_LIFE - SHORTEST_LIFE) * Math.random(),
      });
    }
  };

  return {
    element,
    /** Throws sparks for the impacts among `impacts` not seen before; returns those impacts. */
    update(impacts: readonly ImpactLanding[]): readonly ImpactLanding[] {
      const now = clock();
      const fresh = impacts.filter((impact) => !sprayed.has(impact));
      for (const impact of fresh) {
        sprayed.add(impact);
        spray(impact, now);
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const spark = sparks[i];
        if (spark && now - spark.start >= spark.life) sparks.splice(i, 1);
      }
      sparks.forEach((spark, i) => {
        const age = Math.max(0, now - spark.start);
        const left = 1 - age / spark.life;
        head.copy(spark.from).addScaledVector(spark.velocity, age);
        const tailAge = Math.max(0, age - STREAK_TIME);
        positions.setXYZ(
          2 * i,
          ...spark.from.clone().addScaledVector(spark.velocity, tailAge).toArray(),
        );
        positions.setXYZ(2 * i + 1, head.x, head.y, head.z);
        const temperature = COOLEST + (HOTTEST - COOLEST) * left ** 1.5;
        const { r, g, b } = glowColour(temperature);
        // Brightest while white-hot, dimming as it cools and gone as it vanishes.
        const brightness =
          (1 + (WHITE_HOT_GAIN - 1) * glowStrength(temperature)) * Math.min(1, 3 * left);
        colour.setRGB(r, g, b).multiplyScalar(brightness);
        colours.setXYZ(2 * i + 1, colour.r, colour.g, colour.b);
        colour.multiplyScalar(TAIL);
        colours.setXYZ(2 * i, colour.r, colour.g, colour.b);
      });
      positions.needsUpdate = true;
      colours.needsUpdate = true;
      geometry.setDrawRange(0, 2 * sparks.length);
      return fresh;
    },
    /** How many sparks are in flight: for tests. */
    count: () => sparks.length,
    dispose() {
      sparks.length = 0;
      geometry.dispose();
      element.material.dispose();
    },
  };
};
