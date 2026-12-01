import type { LaserDesign, ParticleBeamDesign } from './design';
import type { BeamKind } from './events';

/** A weapon that fires a beam: a laser, or a charged or neutral particle beam. */
export type BeamWeaponDesign = LaserDesign | ParticleBeamDesign;

/** m/s */
export const SPEED_OF_LIGHT = 299_792_458;
/**
 * Beam weapons hold fire beyond the range where their beam's intensity falls below this, W/m²:
 * about a thousand suns, which takes most of an hour to burn through a few centimetres of armour.
 */
export const USEFUL_INTENSITY = 1e6;

/**
 * A laser or a neutral particle beam does not fire a steady beam. It charges a shot from the
 * ship's power, taking this long at full supply, s: an hour. The energy builds up in the weapon
 * itself, and its losses turn to heat as it charges.
 */
export const SHOT_CHARGE_TIME = 3_600;
/** A full shot leaves the weapon over this long, s. */
export const SHOT_BURN_TIME = 10;
/**
 * A shot lands over this many times the area of the tightest spot the weapon could focus to: at
 * hundreds of times the power it charges with, its optics distort and its beam spreads. Most of a
 * shot fired from far off therefore misses the target or is shed by its armour's glow.
 */
export const SHOT_DISPERSION = 20;
/**
 * A shot's spot is never narrower than this radius, m, however close the target: at a shot's
 * power the weapon cannot be focused tighter. Inside the range where its spot has narrowed to
 * this (see `fullStrengthRange`) a shot lands no harder, and on a ship smaller than the spot only
 * part of it lands at all, so a shot is a heavy blow at any range rather than a certain kill
 * close in.
 */
export const SHOT_MIN_SPOT = 20;
/**
 * Fire control looses a shot only where it lands at this intensity or more, W/m²: over a shot's
 * ten seconds, enough to burn about three millimetres off ablative armour. With the other shot
 * numbers it puts a weapon's effective range where its steady beam would land at
 * `USEFUL_INTENSITY`.
 */
export const USEFUL_SHOT_INTENSITY = 18e6;
/**
 * The share of a neutral particle beam's accelerated ions that come out of the stripping cell as
 * neutral atoms. Stripping the extra electron off a negative hydrogen ion leaves at best about
 * half of them neutral; the rest are stripped bare or keep their charge, and are swept into a
 * beam dump as heat.
 */
export const NEUTRAL_FRACTION = 0.5;

/** C */
const ELEMENTARY_CHARGE = 1.602_176_634e-19;
/** F/m */
const VACUUM_PERMITTIVITY = 8.854_187_8188e-12;
/** A proton's rest energy, mc², J. */
export const PROTON_REST_ENERGY = 1.503_277_618e-10;
/**
 * The current scale of a beam of protons, 4πε₀mc³/e, about 31 MA: a beam's own charge pushes it
 * apart in proportion to its current as a fraction of this.
 */
const PROTON_CHARACTERISTIC_CURRENT =
  (4 * Math.PI * VACUUM_PERMITTIVITY * SPEED_OF_LIGHT * PROTON_REST_ENERGY) / ELEMENTARY_CHARGE;
/** Newton's method stops once the spot radius changes by less than this fraction. */
const SPOT_TOLERANCE = 1e-12;
const SPOT_ITERATIONS = 100;

/** What kind of attack a beam weapon makes. */
export const beamKindOf = (weapon: BeamWeaponDesign): BeamKind => {
  switch (weapon.type) {
    case 'laser':
      return 'laser';
    case 'charged-particle-beam':
      return 'charged-particle';
    case 'neutral-particle-beam':
      return 'neutral-particle';
  }
};

/** The fraction of the electrical power a beam weapon draws that leaves in its beam (0–1). */
export const beamEfficiency = (weapon: BeamWeaponDesign): number =>
  weapon.type === 'neutral-particle-beam'
    ? weapon.efficiency * NEUTRAL_FRACTION
    : weapon.efficiency;

/**
 * Rated electrical input at full integrity, W: what a charged particle beam draws while firing,
 * and what a laser or neutral particle beam draws while charging its shot.
 */
export const beamWeaponPower = (weapon: BeamWeaponDesign): number =>
  weapon.beamPower / beamEfficiency(weapon);

/**
 * Whether a beam weapon charges and fires shots: lasers and neutral particle beams, the ranged
 * weapons. A charged particle beam, a close-in weapon, fires a steady beam.
 */
export const firesShots = (weapon: BeamWeaponDesign): boolean =>
  weapon.type === 'laser' || weapon.type === 'neutral-particle-beam';

/** The beam energy a full shot holds, J: its `beamPower` over the charge time. */
export const fullShotEnergy = (weapon: BeamWeaponDesign): number =>
  weapon.beamPower * SHOT_CHARGE_TIME;

/** The beam power a shot leaves at, W: a full shot's energy over the burn time. */
export const shotPower = (weapon: BeamWeaponDesign): number =>
  fullShotEnergy(weapon) / SHOT_BURN_TIME;

/**
 * The generalised perveance of a charged particle beam, K = (2I/I₀)/(βγ)³: how hard its own
 * charge pushes it apart. Its current I is its power over each proton's energy per unit charge.
 * Faster protons push apart less, as the beam's own magnetic field nearly cancels their repulsion
 * and their greater momentum resists it.
 */
const perveance = (beam: Extract<ParticleBeamDesign, { type: 'charged-particle-beam' }>) => {
  const current = (beam.beamPower * ELEMENTARY_CHARGE) / beam.particleEnergy;
  const gamma = 1 + beam.particleEnergy / PROTON_REST_ENERGY;
  const betaGamma = Math.sqrt(gamma * gamma - 1);
  return (2 * current) / (PROTON_CHARACTERISTIC_CURRENT * betaGamma ** 3);
};

/**
 * The charged beam's angle of spread once it has widened from radius r₀ to r, rad. Its envelope
 * obeys r″ = K/r, so r′² = θ² + 2K·ln(r/r₀): the spread keeps growing as the beam widens.
 */
const bloomedSpread = (divergence: number, k: number, r0: number, r: number): number =>
  Math.sqrt(divergence ** 2 + 2 * k * Math.log(r / r0));

/**
 * Radius of a charged beam's spot at a range, m: the r for which r − r₀ = R·r′(r), r′ its spread
 * there (see `bloomedSpread`). This takes the beam as spreading at its final angle all the way,
 * a little wider than it is close in, and fair once it has grown several times its first width.
 * Solved by Newton's method from above, where the gap closes steadily.
 */
const chargedSpotRadius = (
  beam: Extract<ParticleBeamDesign, { type: 'charged-particle-beam' }>,
  range: number,
): number => {
  const r0 = beam.aperture / 2;
  if (!(range > 0)) return r0;
  const k = perveance(beam);
  const gap = (r: number) => r - r0 - range * bloomedSpread(beam.divergence, k, r0, r);
  // Start above the answer: double out from the cone without blooming until the gap opens.
  let r = r0 + range * beam.divergence;
  while (gap(r) < 0) r *= 2;
  for (let i = 0; i < SPOT_ITERATIONS; i++) {
    const slope = 1 - (range * k) / (r * bloomedSpread(beam.divergence, k, r0, r));
    const next = r - gap(r) / slope;
    if (!(next < r)) break;
    const settled = r - next < SPOT_TOLERANCE * r;
    r = next;
    if (settled) break;
  }
  return r;
};

/**
 * Radius of a beam's spot at a range, m. A laser's is set by diffraction: the Airy disc's first
 * dark ring, 1.22·λ·R/D, and never narrower than the mirror up close. A neutral particle beam
 * spreads in a straight-sided cone from its emitter, r₀ + θ·R. A charged particle beam also
 * blooms under its own charge, so it spreads faster the further it goes. A shot's spot is wider
 * again, `SHOT_DISPERSION` times the area, and never narrower than `SHOT_MIN_SPOT`.
 */
export const spotRadius = (weapon: BeamWeaponDesign, range: number): number =>
  firesShots(weapon)
    ? Math.max(SHOT_MIN_SPOT, tightSpotRadius(weapon, range) * Math.sqrt(SHOT_DISPERSION))
    : tightSpotRadius(weapon, range);

/** Radius of the tightest spot a beam weapon could put on a target at a range, m. */
const tightSpotRadius = (weapon: BeamWeaponDesign, range: number): number => {
  switch (weapon.type) {
    case 'laser':
      return Math.max(weapon.aperture / 2, (1.22 * weapon.wavelength * range) / weapon.aperture);
    case 'neutral-particle-beam':
      return weapon.aperture / 2 + weapon.divergence * range;
    case 'charged-particle-beam':
      return chargedSpotRadius(weapon, range);
  }
};

/**
 * The range at which the tightest spot a beam weapon could focus to has a radius, m; zero for a
 * radius narrower than the beam as it leaves.
 */
const rangeOfTightSpot = (weapon: BeamWeaponDesign, radius: number): number => {
  const r0 = weapon.aperture / 2;
  if (radius < r0) return 0;
  switch (weapon.type) {
    case 'laser':
      return (radius * weapon.aperture) / (1.22 * weapon.wavelength);
    case 'neutral-particle-beam':
      return (radius - r0) / weapon.divergence;
    case 'charged-particle-beam':
      return (radius - r0) / bloomedSpread(weapon.divergence, perveance(weapon), r0, radius);
  }
};

/**
 * Effective range, m: how far out a charged particle beam lands at `USEFUL_INTENSITY`, or a full
 * shot at `USEFUL_SHOT_INTENSITY` over its dispersed spot. Zero for a weapon whose shot would not
 * land that hard even over its narrowest spot.
 */
export const effectiveRange = (weapon: BeamWeaponDesign): number => {
  if (!firesShots(weapon)) {
    return rangeOfTightSpot(weapon, Math.sqrt(weapon.beamPower / (Math.PI * USEFUL_INTENSITY)));
  }
  // The radius of the dispersed spot at the range where the shot is only just useful.
  const radius = Math.sqrt(shotPower(weapon) / (Math.PI * USEFUL_SHOT_INTENSITY));
  return radius < SHOT_MIN_SPOT ? 0 : rangeOfTightSpot(weapon, radius / Math.sqrt(SHOT_DISPERSION));
};

/**
 * How close a target must be for a weapon's shot to land at its greatest intensity, m: where its
 * dispersed spot has narrowed to `SHOT_MIN_SPOT`, or its effective range if that is nearer. A
 * shot fired from closer lands no harder. Zero for a charged particle beam.
 */
export const fullStrengthRange = (weapon: BeamWeaponDesign): number =>
  firesShots(weapon)
    ? Math.min(
        effectiveRange(weapon),
        rangeOfTightSpot(weapon, SHOT_MIN_SPOT / Math.sqrt(SHOT_DISPERSION)),
      )
    : 0;
