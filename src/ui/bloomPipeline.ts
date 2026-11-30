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
 * How a view is drawn: in `full`, with shadows and bloom; in `plain`, without either, for a
 * machine that draws with its processor, where they cost several times the rest of the frame.
 */
export type Rendering = 'full' | 'plain';

/** Whether a WebGL renderer of this name draws with the processor, not a graphics card. */
export const isSoftwareRenderer = (name: string): boolean =>
  /llvmpipe|softpipe|swiftshader|software|basic render/i.test(name);

/** The rendering a machine can afford: `plain` if it has no graphics card to draw with. */
export const affordableRendering = (renderer: THREE.WebGLRenderer): Rendering => {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const names = [
    info ? (gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as unknown) : null,
    gl.getParameter(gl.RENDERER) as unknown,
  ];
  return names.some((name) => typeof name === 'string' && isSoftwareRenderer(name))
    ? 'plain'
    : 'full';
};

/** Draws any number of views of a scene, each into its own part of the canvas. */
export interface Pipeline {
  /** Sets the size of each view, in pixels. */
  setSize(width: number, height: number): void;
  /** Draws the scene through `camera` into the canvas rectangle whose bottom left is (x, y). */
  render(camera: THREE.Camera, x: number, y: number, width: number, height: number): void;
  dispose(): void;
}

/** Bright light is brought into the screen's range by a film-like curve before it is shown. */
const toneMap = (renderer: THREE.WebGLRenderer) => {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
};

const DEFAULT_CUSTOM_TONE_MAPPING = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
/**
 * Scales a colour brighter than the screen can show down until it fits, keeping its hue: a light
 * then shows as its own colour at full brightness, and everything else is left as it is. Without
 * bloom to spread their colour around them, lights put through a film-like curve would wash out
 * to white instead.
 */
const HUE_PRESERVING_TONE_MAPPING =
  'vec3 CustomToneMapping( vec3 color ) { return color / max( 1.0, max( color.r, max( color.g, color.b ) ) ); }';

/** Has `renderer` fit over-bright colours to the screen by scaling them down, keeping their hue. */
const clampToHue = (renderer: THREE.WebGLRenderer) => {
  // three.js leaves its custom tone mapping as a placeholder for an application to fill in. This
  // is the only one in the game, so it is filled in once, for any renderer that asks for it.
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    DEFAULT_CUSTOM_TONE_MAPPING,
    HUE_PRESERVING_TONE_MAPPING,
  );
  renderer.toneMapping = THREE.CustomToneMapping;
};

/** Draws a scene straight to the canvas, with no bloom. */
export const createPlainPipeline = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): Pipeline => {
  clampToHue(renderer);
  return {
    setSize() {
      // Drawn straight to the canvas, which the renderer sizes.
    },
    render(camera, x, y, width, height) {
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      renderer.render(scene, camera);
    },
    dispose() {
      // Nothing of its own to free.
    },
  };
};

/**
 * Draws a scene the way a camera with a limited range sees very bright things: it is drawn in
 * high dynamic range, whatever is brighter than a sunlit surface spills light around itself
 * (bloom), and the result is tone mapped down to the screen, so a drive flame or a hit reads as
 * light, not as a pale patch of paint. One pipeline draws any number of views of the same size.
 */
export const createBloomPipeline = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): Pipeline => {
  toneMap(renderer);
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
    setSize(width, height) {
      sceneTarget.setSize(width, height);
      composer.setSize(width, height);
      bloom.setSize(Math.ceil(width / BLOOM_SCALE), Math.ceil(height / BLOOM_SCALE));
    },
    render(camera, x, y, width, height) {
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
