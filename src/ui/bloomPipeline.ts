import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/** Light brighter than this (scene-linear, where a sunlit white surface is about 1) blooms. */
const BLOOM_THRESHOLD = 3;
const BLOOM_STRENGTH = 0.4;
const BLOOM_RADIUS = 0.45;
/** Opens the exposure up a little, so a hull in half light still reads against the black. */
const EXPOSURE = 1.2;
/** Samples per pixel the scene is drawn with before it is resolved for the bloom. */
const SAMPLES = 4;

/**
 * Draws a scene the way a camera with a limited range sees very bright things: it is drawn in
 * high dynamic range, whatever is brighter than a sunlit surface spills light around itself
 * (bloom), and the result is tone mapped down to the screen, so a drive flame or a hit reads as
 * light, not as a pale patch of paint. One pipeline draws any number of views of the same size,
 * each into its own part of the canvas.
 */
export const createBloomPipeline = (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: SAMPLES }),
  );
  const scenePass = new RenderPass(scene, new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    BLOOM_STRENGTH,
    BLOOM_RADIUS,
    BLOOM_THRESHOLD,
  );
  const output = new OutputPass();
  composer.addPass(scenePass);
  composer.addPass(bloom);
  composer.addPass(output);
  return {
    /** Sets the size of each view, in pixels. */
    setSize(width: number, height: number) {
      composer.setSize(width, height);
    },
    /** Draws the scene through `camera` into the canvas rectangle whose bottom left is (x, y). */
    render(camera: THREE.Camera, x: number, y: number, width: number, height: number) {
      scenePass.camera = camera;
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      composer.render();
    },
    dispose() {
      bloom.dispose();
      output.dispose();
      composer.dispose();
    },
  };
};

/**
 * A colour `gain` times brighter than the screen can show, for things that give off light: the
 * tone mapping brings it back into range, and the bloom spreads what is over the threshold.
 */
export const emissive = (colour: THREE.ColorRepresentation, gain: number): THREE.Color =>
  new THREE.Color(colour).multiplyScalar(gain);
