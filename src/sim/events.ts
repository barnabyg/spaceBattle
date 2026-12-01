import type { SideId } from './battle';
import type { ComponentType, SectionKind, WarheadType } from './design';
import type { MissileTarget } from './missile';
import type { WithdrawalReason } from './orders';
import type { BattleOutcome } from './outcome';
import type { Vec3 } from './vector';

/** What kind of particle beam: charged particles, or neutral atoms. */
export type ParticleBeamKind = 'charged-particle' | 'neutral-particle';
/** What kind of beam: a laser's light, or a particle beam. */
export type BeamKind = 'laser' | ParticleBeamKind;
/** What kind of munition is in flight: a slug from a kinetic gun, or a missile. */
export type MunitionKind = 'slug' | 'missile';
/**
 * What can strike a ship directly: a munition in flight, or a burst of point defence rounds,
 * which are never tracked in flight.
 */
export type ImpactKind = MunitionKind | 'point-defence';
/**
 * Every kind of attack a ship can suffer. Each kind of shield and armour counters some kinds
 * better than others.
 */
export type AttackKind = BeamKind | ImpactKind;
/** What can shoot down a missile: point defence, or an anti-missile missile. */
export type InterceptWeapon = 'point-defence' | 'anti-missile-missile';

/**
 * A beam weapon's beam started landing on a part of the target: a section, or one of its
 * mounts.
 */
export interface HitEvent {
  readonly type: 'hit';
  /** s */
  readonly time: number;
  readonly attacker: SideId;
  readonly target: SideId;
  /** What kind of beam it was. */
  readonly attack: BeamKind;
  readonly section: SectionKind;
  /** The mount struck on that section, or null for the section itself. */
  readonly mount: number | null;
  /** Beam power landing on the part, once the target's magnetic shields turned some away, W. */
  readonly power: number;
  /** Beam power the target's magnetic shields turned away from the part, W. */
  readonly deflected: number;
  /**
   * Of the power landing, what the target's coolant shields carried from the armour into the
   * ship's heat, W; the rest burned the armour.
   */
  readonly absorbed: number;
  /** Beam intensity at the target, once magnetic shields turned some away, W/m². */
  readonly intensity: number;
  /** Radius of the beam's spot at the target, m. */
  readonly spotRadius: number;
  /** Distance the beam travelled, m. */
  readonly range: number;
}

/**
 * A munition struck a part of a ship directly: a slug, a missile with a kinetic warhead, or a
 * burst of point defence rounds (its rounds that landed, taken together). It struck a section,
 * or one of its mounts.
 */
export interface ImpactEvent {
  readonly type: 'impact';
  readonly time: number;
  readonly attacker: SideId;
  readonly target: SideId;
  readonly munition: ImpactKind;
  readonly section: SectionKind;
  /** The mount struck on that section, or null for the section itself. */
  readonly mount: number | null;
  /** The munition's kinetic energy relative to the target, J. */
  readonly energy: number;
  /** The munition's speed relative to the target, m/s. */
  readonly speed: number;
}

/**
 * A laser or a neutral particle beam began to loose its shot at a target. Only the side that
 * fired it hears of it: the target learns of a shot when it lands (see `HitEvent`).
 */
export interface ShotEvent {
  readonly type: 'shot';
  /** s */
  readonly time: number;
  readonly attacker: SideId;
  readonly target: SideId;
  /** What kind of beam it is. */
  readonly attack: BeamKind;
  /** Where the weapon is: its section, and its place in the section's mounts. */
  readonly section: SectionKind;
  readonly mount: number;
  /** The beam energy the shot holds as it begins, J. */
  readonly energy: number;
  /** Distance to the target, m. */
  readonly range: number;
}

/**
 * A launcher launched a missile at a target: an enemy ship, or, for an anti-missile missile, an
 * enemy missile in flight.
 */
export interface LaunchEvent {
  readonly type: 'launch';
  readonly time: number;
  readonly attacker: SideId;
  readonly target: MissileTarget;
  /** The missile's id among the munitions in flight. */
  readonly munition: number;
  /** Where the launcher is: its section, and its place in the section's mounts. */
  readonly section: SectionKind;
  readonly mount: number;
}

/** A side's ship began to withdraw from the battle; every side sees it go. */
export interface WithdrawalEvent {
  readonly type: 'withdrawal';
  readonly time: number;
  readonly side: SideId;
  /** Why it withdraws (see `WithdrawalReason`). */
  readonly reason: WithdrawalReason;
}

/** A side's weapon shot down an enemy missile in flight; it leaves the battle. */
export interface InterceptEvent {
  readonly type: 'intercept';
  readonly time: number;
  /** The side that shot it down. */
  readonly side: SideId;
  /** The side that launched the missile. */
  readonly attacker: SideId;
  /** The missile's id among the munitions in flight. */
  readonly munition: number;
  readonly warhead: WarheadType;
  readonly weapon: InterceptWeapon;
  /**
   * Where the weapon that shot it down is: its section, and its place in the section's mounts;
   * for an anti-missile missile, the launcher that launched it.
   */
  readonly section: SectionKind;
  readonly mount: number;
  /** The anti-missile missile's id among the munitions, or null for point defence. */
  readonly antiMissile: number | null;
  /** Where the missile was shot down, in the world, m. */
  readonly position: Vec3;
  /** From there to the centre of mass of the ship that shot it down, m. */
  readonly distance: number;
  /** The chance the shot that brought it down had of doing so (0–1). */
  readonly chance: number;
}

/**
 * An anti-missile missile's fragmentation warhead burst near the enemy missile it was after but
 * failed to bring it down. The anti-missile missile is spent; the missile flies on.
 */
export interface MissEvent {
  readonly type: 'miss';
  readonly time: number;
  /** The side whose anti-missile missile it was. */
  readonly side: SideId;
  /** The side that launched the missile it missed. */
  readonly attacker: SideId;
  /** The missile's id among the munitions in flight. */
  readonly munition: number;
  /** The anti-missile missile's id. */
  readonly antiMissile: number;
  /** Where the warhead burst, in the world, m. */
  readonly position: Vec3;
  /** From the burst to the missile, m. */
  readonly distance: number;
  /** The chance the burst had of bringing the missile down (0–1). */
  readonly chance: number;
}

/** What a nuclear burst delivered to one part of a ship that faced it. */
export interface NuclearExposure {
  readonly side: SideId;
  readonly section: SectionKind;
  /** The mount on that section, or null for the section itself. */
  readonly mount: number | null;
  /** From the burst to the middle of the part, m. */
  readonly distance: number;
  /** Radiation and heat arriving per area at the part, J/m². */
  readonly fluence: number;
  /** What the part took: the fluence over its silhouette seen from the burst, J. */
  readonly energy: number;
}

/**
 * A missile's nuclear warhead went off, by its proximity fuse or on striking a ship. Its radiation
 * and heat reached every part of every ship that faced the burst and was not shadowed by a
 * section, falling with the square of distance; parts it barely reached are left out.
 */
export interface DetonationEvent {
  readonly type: 'detonation';
  readonly time: number;
  readonly attacker: SideId;
  /** The ship that set it off: its target, or another enemy ship in its path. */
  readonly target: SideId;
  /** The missile's id among the munitions in flight. */
  readonly munition: number;
  /** J */
  readonly yield: number;
  /** Whether it went off on striking the target rather than by its proximity fuse. */
  readonly contact: boolean;
  /** Where it went off, in the world, m. */
  readonly position: Vec3;
  /** Where it went off relative to the target's centre of mass, in world axes, m. */
  readonly offset: Vec3;
  /** From the burst to the target's centre of mass, m. */
  readonly distance: number;
  readonly exposures: readonly NuclearExposure[];
}

/**
 * A magazine holding nuclear missiles was lost, and the fire and blast set off some of their
 * warheads, each releasing a fraction of its yield inside the section.
 */
export interface MagazineExplosionEvent {
  readonly type: 'magazine-explosion';
  readonly time: number;
  readonly side: SideId;
  readonly section: SectionKind;
  /** The magazine's place in the section's components. */
  readonly index: number;
  /** How many warheads went off. */
  readonly warheads: number;
  /** Energy they released together, J. */
  readonly energy: number;
}

/** A section's armour has been broken through; hits now reach its structure and components. */
export interface ArmourBreachedEvent {
  readonly type: 'armour-breached';
  readonly time: number;
  readonly side: SideId;
  readonly section: SectionKind;
}

/** A component's integrity reached zero; it no longer works. */
export interface ComponentLostEvent {
  readonly type: 'component-lost';
  readonly time: number;
  readonly side: SideId;
  readonly section: SectionKind;
  /** Whether it was on a mount rather than inside the section. */
  readonly mounted: boolean;
  /** Its place in the section's components or mounts list. */
  readonly index: number;
  readonly component: ComponentType;
}

/**
 * A ship built to fight has nothing left that can reach the enemy: every weapon lost, or out of
 * the ammunition it fires, and none of its slugs or missiles still on its way. Only its own side
 * hears of it.
 */
export interface DisarmedEvent {
  readonly type: 'disarmed';
  readonly time: number;
  readonly side: SideId;
}

/**
 * A ship's drive was wrecked: it is adrift, fighting on as it drifts but unable to change course
 * or withdraw. Both sides hear of it: the enemy sees its drive go dark.
 */
export interface AdriftEvent {
  readonly type: 'adrift';
  readonly time: number;
  readonly side: SideId;
}

/** A section's own structure was broken through: it and everything in it are lost. */
export interface StructuralFailureEvent {
  readonly type: 'structural-failure';
  readonly time: number;
  readonly side: SideId;
  readonly section: SectionKind;
}

/** The battle is over; nothing changes after this. */
export interface BattleEndedEvent {
  readonly type: 'battle-ended';
  readonly time: number;
  readonly outcome: BattleOutcome;
}

/** Something significant that happened in a battle. */
export type BattleEvent =
  | HitEvent
  | ShotEvent
  | ImpactEvent
  | LaunchEvent
  | InterceptEvent
  | MissEvent
  | DetonationEvent
  | MagazineExplosionEvent
  | ArmourBreachedEvent
  | ComponentLostEvent
  | StructuralFailureEvent
  | WithdrawalEvent
  | DisarmedEvent
  | AdriftEvent
  | BattleEndedEvent;

/**
 * Whether an event concerns a side: its own ship, a shot it loosed, a hit it scored, its missiles
 * and the missiles it shot down or tried to, or the end of the battle.
 */
export const involves = (event: BattleEvent, side: SideId): boolean => {
  switch (event.type) {
    case 'shot':
      return event.attacker === side;
    case 'intercept':
    case 'miss':
      return event.side === side || event.attacker === side;
    case 'hit':
    case 'impact':
    case 'launch':
    case 'detonation':
      return event.attacker === side || event.target === side;
    case 'battle-ended':
    case 'withdrawal':
    case 'adrift':
      return true;
    default:
      return event.side === side;
  }
};
