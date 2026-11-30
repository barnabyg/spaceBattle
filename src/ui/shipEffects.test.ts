import * as THREE from 'three';
import { expect, it } from 'vitest';
import { createShipEffects } from './shipEffects';
import { vec3 } from '../sim/vector';

it('anchors a discharge at its mount, follows the ship transform and clears after firing', () => {
  const effects = createShipEffects();
  const anchor = new THREE.Group();
  anchor.add(effects.element);
  effects.update([{ section: 'forward', mount: 2, kind: 'laser', point: vec3(10, 2, 0) }]);
  const cue = effects.element.children[0];
  expect(cue?.visible).toBe(true);
  anchor.position.set(100, 200, 0);
  anchor.rotation.z = Math.PI / 2;
  anchor.updateMatrixWorld(true);
  const at = cue?.getWorldPosition(new THREE.Vector3());
  expect(at?.x).toBeCloseTo(98);
  expect(at?.y).toBeCloseTo(210);
  effects.update([]);
  expect(cue?.visible).toBe(false);
  effects.dispose();
});

it('flashes only new damage, retains a damage outline, and clears when detail is lost', () => {
  let now = 0;
  const effects = createShipEffects(() => now);
  const part = {
    section: 'forward' as const,
    mount: null,
    min: vec3(0, -2, -2),
    max: vec3(10, 2, 2),
  };
  const damage = {
    section: 'forward' as const,
    mount: null,
    wear: 0.2,
    destroyed: false,
    breached: false,
    point: vec3(5, 0, 0),
    size: vec3(10, 4, 4),
  };
  const at = (time: number, ...args: Parameters<typeof effects.update>) => {
    now = time;
    effects.update(...args);
  };
  at(0, [], [], [part]);
  at(1, [], [damage], [part]);
  const flash = effects.element.getObjectByName('Damage flash');
  const scar = effects.element.getObjectByName('Surface damage');
  expect(flash?.visible).toBe(true);
  expect(scar?.visible).toBe(true);
  at(2, [], [damage], [part]);
  expect(flash?.visible).toBe(false);
  expect(scar?.visible).toBe(true);
  at(3, [], [{ ...damage, wear: 1 }], [part]);
  at(4, [], [{ ...damage, wear: 1 }], [part]);
  expect(flash?.visible).toBe(false);
  at(5, [], [{ ...damage, wear: 1.1 }], [part]);
  expect(flash?.visible).toBe(true);
  at(6, [], [], []);
  expect(scar?.visible).toBe(false);
  at(7, [], [damage], [part]);
  expect(flash?.visible).toBe(false);
  effects.dispose();
});

it('keeps a damage flash for about 0.6 real seconds, however fast the battle runs', () => {
  let now = 10;
  const effects = createShipEffects(() => now);
  const damage = (wear: number) => ({
    section: 'middle' as const,
    mount: null,
    wear,
    destroyed: false,
    breached: false,
    point: vec3(0, 0, 0),
    size: vec3(10, 4, 4),
  });
  effects.update([], [damage(0.1)]);
  effects.update([], [damage(0.2)]);
  const flash = effects.element.getObjectByName('Damage flash');
  // At high time compression many simulated seconds pass between these frames; only real time counts.
  now = 10.5;
  effects.update([], [damage(0.2)]);
  expect(flash?.visible).toBe(true);
  now = 10.65;
  effects.update([], [damage(0.2)]);
  expect(flash?.visible).toBe(false);
  effects.dispose();
});
