/**
 * PROTOTYPE, throwaway: charged ranged beam weapons. Lasers and neutral particle beams charge
 * from the ship's power for about an hour, then fire one heavy, dispersed shot. Charged particle
 * beams, close-in weapons, stay continuous.
 *
 * The question it answers: what does this do to winners and battle length across the hand-made
 * design pairings? Every number here is a guess to be swept from the environment, not a decision.
 */

const environment =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

const setting = (name: string, fallback: number): number => {
  const given = environment[name];
  return given === undefined || given === '' ? fallback : Number(given);
};

const viteEnvironment = (import.meta as { env?: Record<string, unknown> }).env ?? {};

/**
 * On in the game. Off under the test runners, whose tests describe main's continuous beams, so
 * they do not exercise the prototype: Vitest sets VITEST, and the Playwright configuration sets
 * VITE_PROTO_CHARGED=0 for the server it starts. The prototype's batch runner turns it back on.
 */
const enabledByDefault =
  environment.VITEST === undefined && viteEnvironment.VITE_PROTO_CHARGED !== '0';

export const CHARGED_SHOT = {
  /** Off, lasers and neutral particle beams fire continuously as on main. */
  enabled: setting('PROTO_CHARGED', enabledByDefault ? 1 : 0) !== 0,
  /** Time to charge a shot at full supply, s. */
  chargeTime: setting('PROTO_CHARGE_TIME', 3_600),
  /** Time a full shot takes to leave, s. */
  burnTime: setting('PROTO_BURN_TIME', 10),
  /** How many times the area of the tightest spot the shot lands on: the dispersion. */
  dispersion: setting('PROTO_DISPERSION', 36),
  /** Fire control spends a shot freely within this fraction of the weapon's reach. */
  releaseFraction: setting('PROTO_RELEASE', 0.3),
  /** Whether ships arrive with their weapons charged. */
  startCharged: setting('PROTO_START_CHARGED', 1) !== 0,
};

/** Whether a beam weapon of this type charges and fires shots under the prototype. */
export const chargesShots = (type: string): boolean =>
  CHARGED_SHOT.enabled && (type === 'laser' || type === 'neutral-particle-beam');

/** Shots begun since the count was last reset, by side: for the prototype's batch runner only. */
export const shotsFired = new Map<string, number>();
