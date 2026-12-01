import type { ArmourType, Design, HullSize } from '../sim/design';
import { buildDesign, type ShipSpecification } from '../shipyard/shipyard';
import { catalogueComponent } from './components';

/** A hand-written opponent for the campaign: a specification the shipyard builds, for a tier. */
export interface Opponent {
  readonly tier: number;
  /** How it fights, in a few words, such as "missile boat with a gun and anti-missile missiles". */
  readonly style: string;
  readonly specification: ShipSpecification;
  /** Its specification built by the shipyard. */
  readonly design: Design;
}

/** Light frigate machinery: drive, thrusters, reactor, capacitor and sensor. */
const FRIGATE = [
  'drive-light',
  'thrusters-light',
  'reactor-light',
  'capacitor-light',
  'sensor-4',
] as const;
/** Cruiser machinery: drive, thrusters, reactor, capacitor and sensor. */
const CRUISER = [
  'drive-medium',
  'thrusters-medium',
  'reactor-medium',
  'capacitor-heavy',
  'sensor-6',
] as const;
/** Battleship machinery: drive, thrusters, reactor, two capacitors, sensor and four radiators. */
const BATTLESHIP = [
  'drive-heavy',
  'thrusters-heavy',
  'reactor-heavy',
  'capacitor-heavy',
  'capacitor-heavy',
  'sensor-6',
  'radiator-heavy',
  'radiator-heavy',
  'radiator-heavy',
  'radiator-heavy',
] as const;

type Armour = readonly [ArmourType, number];

const specify = (
  name: string,
  hullSize: HullSize,
  components: readonly string[],
  [forward, middle, engine]: readonly [Armour, Armour, Armour],
  propellantMass: number,
): ShipSpecification => ({
  name,
  hullSize,
  components: components.map((id) => ({ component: catalogueComponent(id) })),
  armour: {
    forward: { type: forward[0], thickness: forward[1] },
    middle: { type: middle[0], thickness: middle[1] },
    engine: { type: engine[0], thickness: engine[1] },
  },
  propellantMass,
  reserve: 10e3,
});

const opponent = (tier: number, style: string, specification: ShipSpecification): Opponent => {
  const { design, errors } = buildDesign(specification);
  if (errors.length > 0) {
    throw new Error(`Opponent "${specification.name}": ${errors.join(' ')}`);
  }
  return { tier, style, specification, design };
};

/**
 * The campaign's opponents, a few for each tier. Each is built within its tier's budget (see
 * `BALANCE.tiers`) and keeps to the standard armament of its hull size (see `armamentDepartures`);
 * the higher tiers field better designs under more skilled captains.
 */
export const OPPONENTS: readonly Opponent[] = [
  opponent(
    1,
    'laser frigate with a gun and point defence',
    specify(
      'Corsair',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'laser-400',
        'kinetic-gun',
        'magazine-slugs',
        'point-defence',
        'magazine-rounds',
      ],
      [
        ['heavy', 0.012],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    1,
    'gunboat with missiles and a coolant shield',
    specify(
      'Jackal',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'kinetic-gun',
        'magazine-slugs',
        'launcher',
        'magazine-spike-6',
        'coolant-shield',
      ],
      [
        ['heavy', 0.012],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    1,
    'missile boat with a gun and anti-missile missiles',
    specify(
      'Hornet',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'launcher',
        'magazine-spike-12',
        'magazine-wasp-16',
        'kinetic-gun',
        'magazine-slugs',
      ],
      [
        ['heavy', 0.012],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    2,
    'particle beam brawler with a laser and point defence',
    specify(
      'Brand',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'charged-particle-beam',
        'laser-400',
        'point-defence',
        'magazine-rounds',
      ],
      [
        ['ablative', 0.08],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    2,
    'heavy laser frigate with a gun and point defence',
    specify(
      'Aegis',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'laser-500',
        'kinetic-gun',
        'magazine-slugs',
        'point-defence',
        'magazine-rounds',
      ],
      [
        ['ablative', 0.05],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    2,
    'laser and particle beam picket with point defence',
    specify(
      'Picket',
      'frigate',
      [
        ...FRIGATE,
        'radiator-light',
        'radiator-light',
        'laser-500',
        'charged-particle-beam',
        'point-defence',
        'point-defence',
        'magazine-rounds',
      ],
      [
        ['ablative', 0.01],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      400e3,
    ),
  ),
  opponent(
    3,
    'laser cruiser with a particle beam and coolant shields',
    specify(
      'Paladin',
      'cruiser',
      [
        ...CRUISER,
        'radiator-heavy',
        'radiator-heavy',
        'laser-long-range',
        'laser-500',
        'charged-particle-beam',
        'coolant-shield',
        'coolant-shield',
      ],
      [
        ['heavy', 0.008],
        ['ablative', 0.015],
        ['ablative', 0.015],
      ],
      1_600e3,
    ),
  ),
  opponent(
    3,
    'missile and laser cruiser with a gun and anti-missile missiles',
    specify(
      'Trident',
      'cruiser',
      [
        ...CRUISER,
        'radiator-heavy',
        'radiator-heavy',
        'launcher-fast',
        'magazine-spike-12',
        'magazine-wasp-16',
        'laser-long-range',
        'kinetic-gun',
        'magazine-slugs',
      ],
      [
        ['heavy', 0.008],
        ['ablative', 0.02],
        ['ablative', 0.02],
      ],
      1_600e3,
    ),
  ),
  opponent(
    4,
    'laser battleship with particle beams behind a magnetic shield and coolant shields',
    specify(
      'Sovereign',
      'battleship',
      [
        ...BATTLESHIP,
        'laser-long-range',
        'laser-long-range',
        'charged-particle-beam',
        'charged-particle-beam',
        'magnetic-shield',
        'coolant-shield',
        'coolant-shield',
      ],
      [
        ['ablative', 0.06],
        ['ablative', 0.03],
        ['ablative', 0.03],
      ],
      5_600e3,
    ),
  ),
  opponent(
    4,
    'missile battleship with guns, point defence and anti-missile missiles',
    specify(
      'Leviathan',
      'battleship',
      [
        ...BATTLESHIP,
        'launcher-fast',
        'launcher-fast',
        'magazine-spike-12',
        'magazine-spike-12',
        'magazine-wasp-16',
        'magazine-wasp-16',
        'kinetic-gun',
        'kinetic-gun',
        'magazine-slugs',
        'point-defence',
        'point-defence',
        'magazine-rounds',
      ],
      [
        ['ablative', 0.06],
        ['ablative', 0.04],
        ['ablative', 0.04],
      ],
      5_600e3,
    ),
  ),
  opponent(
    4,
    'laser and neutral particle beam battleship with a gun, a charged particle beam and point defence',
    specify(
      'Juggernaut',
      'battleship',
      [
        ...BATTLESHIP,
        'laser-long-range',
        'neutral-particle-beam',
        'kinetic-gun',
        'magazine-slugs',
        'charged-particle-beam',
        'point-defence',
        'point-defence',
        'point-defence',
        'magazine-rounds',
        'coolant-shield',
        'coolant-shield',
      ],
      [
        ['ablative', 0.06],
        ['ablative', 0.04],
        ['ablative', 0.04],
      ],
      5_600e3,
    ),
  ),
];
