import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TexturePass } from 'three/examples/jsm/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/** Light brighter than this (scene-linear, where a sunlit white surface is about 1) blooms. */
const BLOOM_THRESHOLD = 3;
const BLOOM_STRENGTH = 0.4;
const BLOOM_RADIUS = 0.45;
/** Opens the exposure up a little, so a hull in half light still reads against the black. */
const EXPOSURE = 1.2;
/** Samples per pixel the scene is drawn with before it is resolved for the bloom. */
const SAMPLES = 4;
/** The bloom is blurred at this fraction of the view's size: it is soft, so nothing is lost. */
const BLOOM_SCALE = 2;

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
  // The scene alone is drawn with several samples a pixel, and resolved once. Everything after
  // works on the resolved image: drawing the bloom back into a multisampled target would resolve
  // it a second time, which costs more than the bloom itself where there is no graphics card.
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: SAMPLES,
  });
  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }),
  );
  const scenePass = new TexturePass(sceneTarget.texture);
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
      sceneTarget.setSize(width, height);
      composer.setSize(width, height);
      bloom.setSize(Math.ceil(width / BLOOM_SCALE), Math.ceil(height / BLOOM_SCALE));
    },
    /** Draws the scene through `camera` into the canvas rectangle whose bottom left is (x, y). */
    render(camera: THREE.Camera, x: number, y: number, width: number, height: number) {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      composer.render();
    },
    dispose() {
      scenePass.dispose();
      sceneTarget.dispose();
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
