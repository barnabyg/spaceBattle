import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  MunitionObservation,
  OwnShipObservation,
  ShipAppearance,
  SideObservation,
  SideSetup,
} from '../sim/battle';
import type { BeamKind } from '../sim/events';
import { HULLS, hullLength } from '../sim/hull';
import { IDENTITY, type Quat } from '../sim/quaternion';
import { add, distance, dot, normalize, scale, sub, type Vec3 } from '../sim/vector';
import {
  affordableRendering,
  createBloomPipeline,
  createPlainPipeline,
  emissive,
  type Rendering,
} from './bloomPipeline';
import { createBurstFlash, createInterceptFlash } from './burstFlash';
import { disposeRenderer, disposeScene } from './dispose';
import { el } from './el';
import { createArmourGlow } from './armourGlow';
import { createWreckage } from './wreckage';
import { createCameraShake, joltOfImpact } from './cameraShake';
import { createImpactSpray } from './impactSpray';
import { createShipEffects } from './shipEffects';
import {
  contactModelExtent,
  createContactModel,
  disposeContactModel,
  updateContactModel,
} from './contactModel';
import { CONTACT_DETAIL_TEXT, formatKm } from './format';
import { SIDE_COLOURS } from './mapStyle';
import {
  createShipModel,
  createResolvedShipModel,
  disposeShipModel,
  shipModelNeedsRebuild,
  softGlowTexture,
  updateShipModel,
  updateResolvedShipModel,
} from './shipModel';

/** The sun, far off in this direction (world frame, z up as on the tactical map). */
const SUN_DIRECTION = new THREE.Vector3(0.55, -0.35, 0.75).normalize();
/** How far off the sunlight is placed, m: anywhere well outside the ships. */
const SUN_DISTANCE = 1_000;
/** The sun's disc is this many times brighter than the screen's white, so it blooms. */
const SUN_GAIN = 12;
/** Sunlight on a surface facing it, against which every other light here is judged. */
const SUNLIGHT = 3.2;
/**
 * The most an instrument's exposure brings up a ship seen from its dark side, as light from the
 * instrument's own direction, against the sunlight: none when the instrument looks at the sunlit
 * side, so shadows there stay black, and this much when the sun is right behind the ship.
 */
const EXPOSURE_FILL = 0.14;
/**
 * Starlight: all that reaches a surface the sun does not. Space has no sky to fill shadows in, so
 * this is just enough to tell a shadowed hull from the black behind it.
 */
const STARLIGHT = 0.035;
/** The sun's shadows are drawn over a box this many ship lengths either side of the ship. */
const SHADOW_REACH = 1.1;
const SHADOW_MAP_SIZE = 2_048;
/** The sky (stars and sun) sits on a sphere this far from the camera, m. */
const SKY_RADIUS = 400_000;
const STAR_COUNT = 3_500;
/** Beam landings and slug impacts shown on each ship at once. */
const MAX_SPOTS = 4;
/** A slug's or missile's impact flash. */
const HIT_COLOUR = '#fff1c8';
/**
 * How many times brighter than the screen's white each kind of light is at its brightest, so it
 * blooms: an impact or a beam's spot, a nuclear burst, a missile shot down.
 */
const HIT_GAIN = 4.5;
const BURST_GAIN = 24;
const INTERCEPT_GAIN = 6;
/** A nuclear burst near a ship lights it from that side, and glows beside it. */
const BURST_COLOUR = '#fffbe8';
/** Brightest a burst lights its ship, against the sun's 3. */
const BURST_LIGHT = 40;
/** A missile shot down near a ship flashes beside it, in amber. */
const INTERCEPT_COLOUR = '#ffc24d';
/**
 * What glows where each kind of beam lands: a laser's burning spot, or the violet or blue glow of
 * the vapour a particle beam ionises as it bores in.
 */
const BEAM_SPOT_COLOURS: Readonly<Record<BeamKind, string>> = {
  laser: HIT_COLOUR,
  'charged-particle': '#c9a2ff',
  'neutral-particle': '#9fdcff',
};
/** Slugs or missiles in flight the telescope shows at once, of each. */
const MAX_GLINTS = 512;
const OUTGOING_COLOUR = new THREE.Color('#a8d8ff');
const INCOMING_COLOUR = new THREE.Color('#ff9a7a');
/** A missile's drive flame, which its glint takes on while it burns. */
const DRIVE_FLAME_COLOUR = new THREE.Color('#ffffff');
/**
 * Pixels across: a slug's glint, and a missile's, which is larger and burns bright; an
 * anti-missile missile's is between the two, and takes on a green tinge.
 */
const SLUG_GLINT_SIZE = 3;
const MISSILE_GLINT_SIZE = 7;
const ANTI_MISSILE_GLINT_SIZE = 5;
const ANTI_MISSILE_TINGE = new THREE.Color('#9dffb0');
/** The contact's telescope view frames it at this many ship lengths, unless zoomed. */
const TELESCOPE_DISTANCE = 1.8;
const FOV = 35;
/** Layer 0 holds the sky, which both views see; each ship has a layer of its own. */
const SKY_LAYER = 0;

/** A small deterministic generator, so the star field is the same every time. */
const starRandom = (() => {
  let state = 0x2f6b1d;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
})();

const createSky = () => {
  const sky = new THREE.Group();
  const positions = new Float32Array(STAR_COUNT * 3);
  const colours = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    // Uniform over the sphere: z uniform in [−1, 1], longitude uniform.
    const z = 2 * starRandom() - 1;
    const longitude = 2 * Math.PI * starRandom();
    const r = Math.sqrt(1 - z * z);
    positions.set([r * Math.cos(longitude), r * Math.sin(longitude), z], i * 3);
    // Most stars faint, a few bright; a slight spread of colour from blue-white to amber.
    const brightness = 0.06 + 0.84 * starRandom() ** 5;
    const warmth = starRandom() - 0.5;
    colours.set(
      [brightness * (1 + 0.15 * warmth), brightness, brightness * (1 - 0.25 * warmth)],
      i * 3,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const stars = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      size: 2,
      sizeAttenuation: false,
      vertexColors: true,
      depthWrite: false,
    }),
  );
  const sun = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: softGlowTexture(),
      color: emissive('#fff6e6', SUN_GAIN),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sun.position.copy(SUN_DIRECTION);
  sun.scale.setScalar(0.06);
  sky.add(stars, sun);
  sky.scale.setScalar(SKY_RADIUS);
  sky.renderOrder = -1;
  sky.traverse((object) => {
    object.layers.set(SKY_LAYER);
    object.renderOrder = -1;
  });
  return sky;
};

/** One ship as the view draws it, alone on its own layer at the origin. */
interface ShipView {
  readonly effects: ReturnType<typeof createShipEffects>;
  /** Armour glowing where beams struck it (see `createArmourGlow`). */
  readonly glow: ReturnType<typeof createArmourGlow>;
  /** The ship coming apart as it loses parts (see `createWreckage`). */
  readonly wreckage: ReturnType<typeof createWreckage>;
  /** Sparks thrown where slugs and missiles strike it (see `createImpactSpray`). */
  readonly spray: ReturnType<typeof createImpactSpray>;
  modelSource: 'design' | 'contact' | 'empty';
  readonly side: SideSetup;
  readonly colour: string;
  readonly layer: number;
  length: number;
  /** Turned to the ship's orientation; holds its model and hit spots. */
  readonly anchor: THREE.Group;
  model: THREE.Group;
  readonly spots: readonly THREE.Sprite[];
  readonly hitLight: THREE.PointLight;
  /** A nuclear burst's light, from the burst's direction in the world frame. */
  readonly burstLight: THREE.DirectionalLight;
  /** Its glow, out beyond the ship in that direction. */
  readonly burstGlow: THREE.Sprite;
  /** The flash of a missile it shot down, out beyond the ship in that missile's direction. */
  readonly interceptGlow: THREE.Sprite;
}

const setLayer = (object: THREE.Object3D, layer: number) => {
  object.traverse((o) => {
    o.layers.set(layer);
  });
  castShadows(object);
};

/**
 * Has every solid, lit surface under `object` cast the sun's shadow and take the shadows of the
 * rest. Glows, plumes and fading debris give or pass light, so they do neither.
 */
const castShadows = (object: THREE.Object3D) => {
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const material: unknown = o.material;
    const solid = material instanceof THREE.MeshStandardMaterial && !material.transparent;
    o.castShadow = solid;
    o.receiveShadow = solid;
  });
};

const createShipView = (
  scene: THREE.Scene,
  side: SideSetup,
  layer: number,
  colour: string,
  knownDesign = true,
): ShipView => {
  const anchor = new THREE.Group();
  const model = knownDesign ? createShipModel(side.design, {}, colour) : new THREE.Group();
  const effects = createShipEffects();
  const glow = createArmourGlow();
  const wreckage = createWreckage();
  const spray = createImpactSpray();
  const spots = Array.from({ length: MAX_SPOTS }, () => {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: softGlowTexture(),
        color: HIT_COLOUR,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sprite.visible = false;
    return sprite;
  });
  // Always present, dark when nothing lands, so the number of lights (and shaders) never changes.
  const hitLight = new THREE.PointLight('#ffcf8a', 0, 0, 2);
  anchor.add(
    model,
    effects.element,
    glow.element,
    wreckage.element,
    spray.element,
    ...spots,
    hitLight,
  );
  setLayer(anchor, layer);
  // The burst is placed in world axes, so it sits outside the anchor, which turns with the ship.
  const burstLight = new THREE.DirectionalLight(BURST_COLOUR, 0);
  const burstGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: softGlowTexture(),
      color: emissive(BURST_COLOUR, BURST_GAIN),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  burstGlow.visible = false;
  const interceptGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: softGlowTexture(),
      color: emissive(INTERCEPT_COLOUR, INTERCEPT_GAIN),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  interceptGlow.visible = false;
  burstLight.layers.set(layer);
  burstGlow.layers.set(layer);
  interceptGlow.layers.set(layer);
  scene.add(anchor, burstLight, burstGlow, interceptGlow);
  return {
    effects,
    glow,
    wreckage,
    spray,
    modelSource: knownDesign ? 'design' : 'empty',
    side,
    colour,
    layer,
    length: knownDesign ? hullLength(HULLS[side.design.hullSize]) : 80,
    anchor,
    model,
    spots,
    hitLight,
    burstLight,
    burstGlow,
    interceptGlow,
  };
};

const toQuaternion = (q: Quat, target: THREE.Quaternion) => target.set(q.x, q.y, q.z, q.w);

const outward = new THREE.Vector3();

/** Something glowing where it lands on a ship: a beam's spot or a slug's impact flash. */
interface Flash {
  readonly point: Vec3;
  /** Across, m. */
  readonly size: number;
  /** 0–1 */
  readonly strength: number;
  readonly colour: string;
}

/** What glows on a ship: each beam's spot, brighter the more intense, and each slug's impact. */
const flashesOf = (look: Pick<ShipAppearance, 'impacts' | 'beamsLanding'>): Flash[] => [
  ...look.impacts.map((impact) => ({
    point: impact.point,
    // A flash that grows with the energy released: about 14 m across for a gigajoule.
    size: Math.max(6, 14 * Math.cbrt(impact.energy / 1e9)),
    strength: 1,
    colour: HIT_COLOUR,
  })),
  ...look.beamsLanding.map((landing) => {
    const intensity = landing.power / (Math.PI * landing.spotRadius ** 2);
    return {
      point: landing.point,
      size: Math.max(4, 5 * landing.spotRadius),
      strength: Math.min(1, Math.max(0.35, (Math.log10(intensity) - 5.5) / 2.5)),
      colour: BEAM_SPOT_COLOURS[landing.attack],
    };
  }),
];

/**
 * Brings a ship's model, orientation, hit spots and sparks up to date with what is observed;
 * returns the impacts on it not seen before.
 */
const updateShipView = (view: ShipView, orientation: Quat, look: ShipAppearance) => {
  view.effects.update(look.firing, look.damage, look.parts);
  view.glow.update(look.armourGlow, look.parts, look.beamsLanding);
  view.wreckage.update(
    look.damage,
    (section, mount) =>
      view.side.design.sections.find((s) => s.kind === section)?.mounts[mount]?.type,
  );
  toQuaternion(orientation, view.anchor.quaternion);
  if (view.modelSource !== 'design' || shipModelNeedsRebuild(view.model, look)) {
    view.anchor.remove(view.model);
    disposeShipModel(view.model);
    view.model = createShipModel(view.side.design, look, view.colour);
    view.modelSource = 'design';
    setLayer(view.model, view.layer);
    view.anchor.add(view.model);
  } else {
    updateShipModel(view.model, look);
  }
  showFlashes(view, look);
  return view.spray.update(look.impacts);
};

/** Shows where beams and slugs land on a ship. */
const showFlashes = (view: ShipView, look: Pick<ShipAppearance, 'impacts' | 'beamsLanding'>) => {
  // Beams are invisible in vacuum and slugs too fast to see; only where they land glows.
  const flashes = flashesOf(look);
  let brightest = 0;
  view.spots.forEach((sprite, i) => {
    const flash = flashes[i];
    sprite.visible = flash !== undefined;
    if (!flash) return;
    const { point, size, strength, colour } = flash;
    // Beams land on the line of fire through the centre of mass, on the side they came from, so
    // outward from the centre of mass is back towards the attacker; slugs strike near it.
    outward.set(point.x, point.y, point.z).normalize();
    // Half a glow out from the surface, so the hull hides it only when the spot faces away.
    sprite.position.set(point.x, point.y, point.z).addScaledVector(outward, size / 2);
    sprite.scale.setScalar(size * (0.85 + 0.3 * Math.random()));
    sprite.material.opacity = strength;
    sprite.material.color.set(colour).multiplyScalar(HIT_GAIN);
    if (strength > brightest) {
      brightest = strength;
      view.hitLight.position.copy(sprite.position).addScaledVector(outward, 3);
    }
  });
  view.hitLight.intensity = 600 * brightest;
};

/**
 * Lights a ship from a nuclear burst `offset` from it (world axes, m), `strength` from 1 fading to
 * 0, or puts the light out when there is none. Bursts go off kilometres away, far outside the
 * view, so the glow stands in for it a ship's length or so out in its direction.
 */
const showBurst = (view: ShipView, burst: { offset: Vec3; strength: number } | null) => {
  view.burstGlow.visible = burst !== null;
  view.burstLight.intensity = burst ? BURST_LIGHT * burst.strength : 0;
  if (!burst) return;
  const towards = normalize(burst.offset);
  view.burstLight.position.set(towards.x, towards.y, towards.z).multiplyScalar(1_000);
  view.burstGlow.position.set(towards.x, towards.y, towards.z).multiplyScalar(1.5 * view.length);
  view.burstGlow.scale.setScalar(view.length * (1 + 2 * burst.strength));
  view.burstGlow.material.opacity = burst.strength;
};

/**
 * Flashes beside a ship where a missile it shot down was, `offset` from it (world axes, m),
 * `strength` from 1 fading to 0; or hides the flash when there is none. Missiles are shot down
 * kilometres out, far outside the view, so the flash stands in a ship's length or so out in that
 * direction.
 */
const showIntercept = (view: ShipView, shot: { offset: Vec3; strength: number } | null) => {
  view.interceptGlow.visible = shot !== null;
  if (!shot) return;
  const towards = normalize(shot.offset);
  view.interceptGlow.position
    .set(towards.x, towards.y, towards.z)
    .multiplyScalar(1.2 * view.length);
  view.interceptGlow.scale.setScalar(view.length * (0.3 + 0.5 * shot.strength));
  view.interceptGlow.material.opacity = shot.strength;
};

const lineOfSight = new THREE.Vector3();
const fillFrom = new THREE.Vector3();

/**
 * Where the telescope, looking from `own` at the contact at `contact`, sees a munition against
 * the contact: where the line of sight through the munition meets the plane through the contact
 * square to the telescope, relative to the contact, m. Slugs on their way to the contact gather
 * on it, or where fire control expected it to be. Null when the munition is behind the telescope.
 */
const telescopePosition = (munition: MunitionObservation, own: Vec3, contact: Vec3) => {
  const sight = sub(contact, own);
  const towards = sub(munition.position, own);
  const along = dot(towards, sight);
  return along > 0 ? sub(add(own, scale(towards, dot(sight, sight) / along)), contact) : null;
};

/**
 * The instrument view: the battle as the ship's telescopes see it, beside the tactical map. Ships
 * tens of metres long, tens of thousands of kilometres apart, cannot share one frame, so it is
 * split: the own ship above, orbited freely, and the contact below as the telescope sees it,
 * along the line of sight from the own ship, with any slugs and missiles in flight seen against
 * it, missiles larger and flaring white while their drives burn. The own ship is drawn in full;
 * the contact only as the sensors make it out (see `createContactModel`), unless test mode hands
 * `update` the enemy's own view of its ship to draw in full. One renderer draws both halves, with
 * shadows and bloom (`rendering`) unless the machine has no graphics card to draw them with.
 */
export const createInstrumentView = (
  sides: readonly SideSetup[],
  colours: readonly string[] = SIDE_COLOURS,
  rendering?: Rendering,
) => {
  const ownSide = sides[0];
  const contactSide = sides[1];
  if (!ownSide || !contactSide) throw new Error('The instrument view needs two sides');

  const caption = (text: string) => el('span', { className: 'instrument-view__caption', text });
  const ownCaption = caption(`${ownSide.name} · ${ownSide.design.name}`);
  const contactCaption = caption(contactSide.name);
  const detailStages = ['position', 'silhouette', 'sections', 'mounts'] as const;
  const stageLabels = detailStages.map((detail) =>
    el('li', { text: CONTACT_DETAIL_TEXT[detail], attrs: { 'data-detail': detail } }),
  );
  const detailExplanation = el('span', { className: 'contact-detail__explanation' });
  const contactDetail = el(
    'div',
    { className: 'contact-detail', attrs: { 'aria-label': 'Resolved contact detail' } },
    el('ol', { className: 'contact-detail__stages' }, ...stageLabels),
    detailExplanation,
  );
  const ownPane = el(
    'div',
    {
      className: 'instrument-view__pane instrument-view__pane--own',
      attrs: { 'aria-label': 'Own ship' },
    },
    ownCaption,
    el('span', { className: 'instrument-view__hint', text: 'Drag to orbit · wheel to zoom' }),
  );
  const contactPane = el(
    'div',
    {
      className: 'instrument-view__pane instrument-view__pane--contact',
      attrs: { 'aria-label': 'Contact through telescope' },
    },
    el('div', {}, contactCaption, contactDetail),
    el('span', { className: 'instrument-view__hint', text: 'Telescope · wheel to zoom' }),
  );
  const element = el(
    'section',
    { className: 'instrument-view', attrs: { 'aria-label': 'Instrument view' } },
    ownPane,
    contactPane,
  );

  // Pixel ratio 1 keeps two views cheap at 4K.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.setScissorTest(true);
  const full = (rendering ?? affordableRendering(renderer)) === 'full';
  renderer.shadowMap.enabled = full;
  element.dataset.rendering = full ? 'full' : 'plain';
  element.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000000');
  const sky = createSky();
  scene.add(sky);
  const sunlight = new THREE.DirectionalLight('#fff4e0', SUNLIGHT);
  sunlight.position.copy(SUN_DIRECTION).multiplyScalar(SUN_DISTANCE);
  // Hard sunlight and black shadows: a ship shades itself, which is what gives it bulk.
  sunlight.castShadow = full;
  sunlight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const ambient = new THREE.AmbientLight('#8090b0', STARLIGHT);
  sunlight.layers.enableAll();
  ambient.layers.enableAll();
  // Always present, so the number of lights (and shaders) never changes.
  const fill = new THREE.DirectionalLight('#aab6cc', 0);
  fill.layers.enableAll();
  scene.add(sunlight, ambient, fill);
  const pipeline = (full ? createBloomPipeline : createPlainPipeline)(renderer, scene);

  const own = createShipView(scene, ownSide, 1, colours[0] ?? '#ffffff');
  const contact = createShipView(scene, contactSide, 2, colours[1] ?? '#ffffff', false);
  const fogged = createContactModel(contact.colour);
  contact.anchor.add(fogged);
  setLayer(fogged, contact.layer);

  // Slugs and missiles in flight as the telescope sees them against the contact, drawn over it.
  const glintsOf = (size: number) => {
    const positions = new THREE.BufferAttribute(new Float32Array(MAX_GLINTS * 3), 3);
    const colours = new THREE.BufferAttribute(new Float32Array(MAX_GLINTS * 3), 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', positions);
    geometry.setAttribute('color', colours);
    geometry.setDrawRange(0, 0);
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size,
        sizeAttenuation: false,
        vertexColors: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    points.frustumCulled = false;
    points.renderOrder = 1;
    points.layers.set(contact.layer);
    scene.add(points);
    let shown = 0;
    return {
      clear() {
        shown = 0;
      },
      add(at: Vec3, colour: THREE.Color) {
        if (shown === MAX_GLINTS) return;
        positions.setXYZ(shown, at.x, at.y, at.z);
        colours.setXYZ(shown, colour.r, colour.g, colour.b);
        shown += 1;
      },
      show() {
        positions.needsUpdate = true;
        colours.needsUpdate = true;
        geometry.setDrawRange(0, shown);
      },
    };
  };
  const slugGlints = glintsOf(SLUG_GLINT_SIZE);
  const missileGlints = glintsOf(MISSILE_GLINT_SIZE);
  const antiMissileGlints = glintsOf(ANTI_MISSILE_GLINT_SIZE);
  const glintColour = new THREE.Color();
  const burstFlash = createBurstFlash();
  const shake = createCameraShake();
  const joltOffset = new THREE.Vector3();
  /** The nuclear burst the own ship last jolted for. */
  let joltedBy: unknown = null;
  const interceptFlash = createInterceptFlash();

  const camera = (view: ShipView) => {
    const c = new THREE.PerspectiveCamera(FOV, 1, 0.5, SKY_RADIUS * 2);
    c.up.set(0, 0, 1);
    c.layers.enable(view.layer);
    return c;
  };
  const ownCamera = camera(own);
  ownCamera.position.set(-1.2, -1.6, 0.8).multiplyScalar(own.length);
  const controls = new OrbitControls(ownCamera, ownPane);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minDistance = own.length * 0.4;
  controls.maxDistance = own.length * 12;

  const contactCamera = camera(contact);
  let telescopeZoom = TELESCOPE_DISTANCE;
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    telescopeZoom = Math.min(12, Math.max(0.9, telescopeZoom * Math.exp(event.deltaY * 0.001)));
  };
  contactPane.addEventListener('wheel', onWheel, { passive: false });

  let width = 0;
  let height = 0;
  const resize = () => {
    width = element.clientWidth;
    height = element.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    // Both halves are the same size, so one pipeline draws both; an odd row is left between them.
    const half = Math.floor(height / 2);
    if (half === 0) return;
    pipeline.setSize(width, half);
    ownCamera.aspect = width / half;
    ownCamera.updateProjectionMatrix();
    contactCamera.aspect = width / half;
    contactCamera.updateProjectionMatrix();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(element);

  let ownPosition: Vec3 | null = null;
  let contactPosition: Vec3 | null = null;

  /**
   * Draws one half: the sky around the camera, then the ship on the camera's layer, with the
   * sun's shadows drawn over a box that just holds that ship.
   */
  const renderView = (camera: THREE.PerspectiveCamera, view: ShipView, y: number, h: number) => {
    sky.position.copy(camera.position);
    const reach = SHADOW_REACH * view.length;
    const shadow = sunlight.shadow;
    shadow.camera.left = shadow.camera.bottom = -reach;
    shadow.camera.right = shadow.camera.top = reach;
    shadow.camera.near = SUN_DISTANCE - reach;
    shadow.camera.far = SUN_DISTANCE + reach;
    shadow.camera.updateProjectionMatrix();
    // Offsets of about a shadow texel keep a lit surface from shading itself.
    shadow.normalBias = (3 * reach) / SHADOW_MAP_SIZE;
    // How far round to the ship's dark side the camera is: 0 with the sun behind it, 1 facing it.
    const darkSide = 0.5 - 0.5 * fillFrom.copy(camera.position).normalize().dot(SUN_DIRECTION);
    fill.position.copy(camera.position);
    fill.intensity = SUNLIGHT * EXPOSURE_FILL * darkSide ** 2;
    pipeline.render(camera, 0, y, width, h);
  };

  return {
    element,
    /**
     * Shows what the side observes. In test mode, `enemy` is the enemy's own view of its ship,
     * which the contact is drawn from in full.
     */
    update(observation: SideObservation, enemy?: OwnShipObservation) {
      const ship = observation.ownShip;
      const struck = updateShipView(own, ship.orientation, ship.appearance);
      ownPosition = ship.position;
      const seen = observation.contacts.find((c) => c.sideId === contactSide.id);
      contact.anchor.visible = seen !== undefined;
      contactPosition = seen?.position ?? null;
      contactDetail.hidden = seen === undefined;
      contactPane.dataset.detail =
        enemy && seen ? 'test-mode' : seen?.fullyResolved ? 'full' : (seen?.detail ?? 'none');
      if (!seen) contactCaption.textContent = `${contactSide.name} · no contact`;
      slugGlints.clear();
      missileGlints.clear();
      antiMissileGlints.clear();
      if (seen) {
        const range = formatKm(distance(seen.position, ship.position));
        const detailed = seen.fullyResolved ? seen.detailedAppearance : null;
        contact.model.visible = enemy !== undefined || detailed !== null;
        fogged.visible = enemy === undefined && detailed === null;
        if (enemy) {
          contact.length = hullLength(HULLS[contactSide.design.hullSize]);
          updateShipView(contact, enemy.orientation, enemy.appearance);
          contactCaption.textContent = `${contactSide.name} · ${contactSide.design.name} · ${range} · Test mode: full detail`;
          detailExplanation.textContent = 'Full design and state shown by Test mode.';
        } else if (detailed) {
          toQuaternion(seen.orientation ?? IDENTITY, contact.anchor.quaternion);
          if (contact.modelSource !== 'contact' || shipModelNeedsRebuild(contact.model, detailed)) {
            contact.anchor.remove(contact.model);
            disposeShipModel(contact.model);
            contact.model = createResolvedShipModel(detailed, contact.colour);
            contact.modelSource = 'contact';
            setLayer(contact.model, contact.layer);
            contact.anchor.add(contact.model);
          } else {
            updateResolvedShipModel(contact.model, {
              ...detailed,
              falter: seen.appearance.driveFalter,
            });
          }
          contact.length = seen.hullSize ? hullLength(HULLS[seen.hullSize]) : 80;
          showFlashes(contact, seen.appearance);
          contact.spray.update(seen.appearance.impacts);
          contact.glow.update(
            seen.appearance.armourGlow,
            seen.appearance.parts,
            seen.appearance.beamsLanding,
          );
          contactCaption.textContent = `${contactSide.name} · ${seen.hullSize ?? 'unknown hull'} · Full exterior detail · ${range}`;
          detailExplanation.textContent =
            'Every surviving section and mount is currently resolved. Full exterior detail; interior equipment and stores remain hidden.';
        } else {
          toQuaternion(seen.orientation ?? IDENTITY, contact.anchor.quaternion);
          updateContactModel(fogged, seen);
          castShadows(fogged);
          // Never frame an ordinary contact using its undisclosed design dimensions.
          contact.length = contactModelExtent(fogged) ?? 80;
          showFlashes(contact, seen.appearance);
          contact.spray.update(seen.appearance.impacts);
          contact.glow.update(
            seen.appearance.armourGlow,
            seen.appearance.outline.length > 0 ? seen.appearance.outline : seen.appearance.parts,
            seen.appearance.beamsLanding,
          );
          contactCaption.textContent = `${contactSide.name} · ${seen.hullSize ?? 'unknown hull'} · ${CONTACT_DETAIL_TEXT[seen.detail]} · ${range}`;
          const descriptions = {
            position: 'Position tracked; shape and equipment unresolved.',
            silhouette: 'Overall shape resolved; sections and equipment unresolved.',
            sections: `Sections resolved and aimable: ${seen.sections.length}. Unresolved features stay plain.`,
            mounts: `Resolved and aimable — sections: ${seen.sections.length}; mounts: ${seen.mounts.length}. Other equipment remains hidden.`,
          };
          detailExplanation.textContent = descriptions[seen.detail];
        }
        if (!enemy) {
          contact.effects.update(
            seen.appearance.firing,
            seen.appearance.damage,
            seen.appearance.parts,
          );
          // Only the mounts the sensors make out show what they were.
          contact.wreckage.update(
            seen.appearance.damage,
            (section, mount) =>
              seen.mounts.find((m) => m.section === section && m.mount === mount)?.component.type,
          );
        }
        for (const [index, label] of stageLabels.entries()) {
          if (!enemy && !detailed && detailStages[index] === seen.detail)
            label.setAttribute('aria-current', 'step');
          else label.removeAttribute('aria-current');
        }
        const stages = contactDetail.querySelector('ol');
        if (stages) stages.hidden = enemy !== undefined || detailed !== null;
        for (const munition of observation.munitions) {
          const at = telescopePosition(munition, ship.position, seen.position);
          if (!at) continue;
          glintColour.copy(munition.attacker === ship.sideId ? OUTGOING_COLOUR : INCOMING_COLOUR);
          if (munition.kind === 'slug') {
            slugGlints.add(at, glintColour);
          } else if (munition.role === 'anti-missile') {
            glintColour.lerp(ANTI_MISSILE_TINGE, 0.6);
            if (munition.thrust > 0) glintColour.lerp(DRIVE_FLAME_COLOUR, 0.4);
            antiMissileGlints.add(at, glintColour);
          } else {
            if (munition.thrust > 0) glintColour.lerp(DRIVE_FLAME_COLOUR, 0.6);
            missileGlints.add(at, glintColour);
          }
        }
      }
      slugGlints.show();
      missileGlints.show();
      antiMissileGlints.show();
      const flash = burstFlash(observation);
      const shot = interceptFlash(observation);
      // The own ship jolts as it is struck, or as a nuclear burst near it boils its surface away.
      for (const impact of struck) shake.kick(joltOfImpact(impact.energy));
      if (flash && flash.detonation !== joltedBy && flash.detonation.target === ship.sideId) {
        joltedBy = flash.detonation;
        const energy = flash.detonation.exposures
          .filter((exposure) => exposure.side === ship.sideId)
          .reduce((total, exposure) => total + exposure.energy, 0);
        if (energy > 0) shake.kick(joltOfImpact(energy));
      }
      for (const view of [own, contact]) {
        const near = flash?.detonation.target === view.side.id ? flash : null;
        showBurst(view, near && { offset: near.detonation.offset, strength: near.strength });
        const at = view === own ? ship.position : seen?.position;
        const by = shot?.intercept.side === view.side.id && at ? shot : null;
        showIntercept(
          view,
          by && at ? { offset: sub(by.intercept.position, at), strength: by.strength } : null,
        );
      }
    },
    render() {
      if (width === 0 || height === 0) return;
      controls.update();
      if (ownPosition && contactPosition) {
        // The telescope looks from the own ship, so the contact is seen from that direction.
        const towardsOwn = normalize(sub(ownPosition, contactPosition));
        lineOfSight.set(towardsOwn.x, towardsOwn.y, towardsOwn.z);
        contactCamera.position.copy(lineOfSight).multiplyScalar(telescopeZoom * contact.length);
        // Keep the map's z up, unless looking straight along it.
        if (Math.abs(lineOfSight.z) > 0.999) contactCamera.up.set(0, 1, 0);
        else contactCamera.up.set(0, 0, 1);
        contactCamera.lookAt(0, 0, 0);
      }
      const half = Math.floor(height / 2);
      if (half === 0) return;
      // Jolted only while it is drawn, so the player's own view is left where they put it.
      const jolt = shake.offset(ownCamera.position.length(), joltOffset);
      ownCamera.position.add(jolt);
      // Viewports count from the bottom: the own ship takes the top half.
      renderView(ownCamera, own, height - half, half);
      ownCamera.position.sub(jolt);
      renderView(contactCamera, contact, 0, half);
    },
    dispose() {
      resizeObserver.disconnect();
      contactPane.removeEventListener('wheel', onWheel);
      controls.dispose();
      own.effects.dispose();
      contact.effects.dispose();
      own.glow.dispose();
      contact.glow.dispose();
      own.wreckage.dispose();
      contact.wreckage.dispose();
      own.spray.dispose();
      contact.spray.dispose();
      disposeShipModel(own.model);
      disposeShipModel(contact.model);
      disposeContactModel(fogged);
      pipeline.dispose();
      disposeScene(scene);
      disposeRenderer(renderer);
    },
  };
};
