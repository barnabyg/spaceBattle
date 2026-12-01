import type {
  ContactObservation,
  MissileDesignObservation,
  MissileObservation,
  ShotObservation,
  SideObservation,
  WeaponReadiness,
  WeaponsObservation,
} from '../sim/battle';
import type { MissileRole } from '../sim/design';
import type { ManoeuvreObservation } from '../sim/manoeuvre';
import { MISSILE_REACH_TIME, targetsMissile } from '../sim/missile';
import type { AimPoint, FireMode, ManoeuvreGoal, Order, PointDefencePriority } from '../sim/orders';
import { DEFAULT_PRIORITIES, POWER_SYSTEMS, type PowerSystem } from '../sim/power';
import { distance, length, vec3 } from '../sim/vector';
import { COMPONENT_TEXT, SECTION_TEXT } from './damagePanel';
import { el } from './el';
import { hasEquipment, hasPoweredWeapons } from './equipment';
import {
  formatDuration,
  formatKm,
  formatKmPerS,
  formatMetresPerS,
  formatMW,
  formatPercent,
} from './format';

const DEGREES = Math.PI / 180;

const numberInput = (label: string, value: number, attrs: Record<string, string>) => {
  const input = el('input', { attrs: { type: 'number', value: String(value), ...attrs } });
  return {
    input,
    element: el('label', { className: 'field' }, el('span', { text: label }), input),
  };
};

const button = (text: string) =>
  el('button', { className: 'order-button', text, attrs: { type: 'button' } });

/** Shows whether a toggle order is in effect, to sight and to assistive tech alike. */
const setPressed = (orderButton: HTMLButtonElement, pressed: boolean) => {
  orderButton.classList.toggle('active', pressed);
  orderButton.setAttribute('aria-pressed', String(pressed));
};

/** Explain unavailable equipment beside the controls, on hover and to assistive tech. */
const setAvailability = (orderButton: HTMLButtonElement, reason: string | null) => {
  orderButton.disabled = reason !== null;
  if (reason === null) {
    orderButton.removeAttribute('title');
    orderButton.removeAttribute('aria-description');
  } else {
    orderButton.title = reason;
    orderButton.setAttribute('aria-description', reason);
  }
};

/** An aim point as the value of an option: "whole", "middle" or "forward/0". */
const aimValue = (aim: AimPoint | null): string =>
  aim === null ? 'whole' : aim.mount === null ? aim.section : `${aim.section}/${String(aim.mount)}`;

/** What the weapons can aim at on a contact: the whole ship, and each part the sensors make out. */
export const aimOptions = (
  contact: ContactObservation | undefined,
): readonly { readonly aim: AimPoint | null; readonly text: string }[] => [
  { aim: null, text: 'Whole ship' },
  ...(contact?.sections ?? []).flatMap((section) => [
    { aim: { section: section.kind, mount: null }, text: `${SECTION_TEXT[section.kind]} section` },
    ...(contact?.mounts ?? [])
      .filter((mount) => mount.section === section.kind)
      .map((mount) => ({
        aim: { section: mount.section, mount: mount.mount },
        text: `${SECTION_TEXT[mount.section]} mount ${String(mount.mount + 1)} · ${COMPONENT_TEXT[mount.component.type]}`,
      })),
  ]),
];

const GOAL_TEXT: Readonly<Record<ManoeuvreGoal, string>> = {
  close: 'Closing to',
  hold: 'Holding',
  open: 'Opening to',
  'match-velocity': 'Matching velocity',
};

const SYSTEM_TEXT: Readonly<Record<PowerSystem, string>> = {
  drive: 'Drive',
  shields: 'Shields',
  weapons: 'Weapons',
  capacitors: 'Capacitors',
};

/** The active goal and how far off it the ship is, e.g. "Holding 100,000 km · error 1,200 km". */
const describeGoal = (m: ManoeuvreObservation): string => {
  const goal = m.range === null ? GOAL_TEXT[m.goal] : `${GOAL_TEXT[m.goal]} ${formatKm(m.range)}`;
  const error =
    m.rangeError === null
      ? `${formatMetresPerS(length(m.velocityError))} off`
      : `error ${formatKm(m.rangeError)}`;
  return `${goal} · ${error}`;
};

/** What the autopilot is doing now, and its next planned burn. */
const describePlan = (m: ManoeuvreObservation): string => {
  const next = m.plannedBurns[0];
  if (m.phase === 'burning') return `Burning · about ${formatDuration(next?.duration ?? 0)}`;
  if (m.phase === 'turning') return 'Turning to burn';
  if (!next) return 'Coasting · no burn planned';
  return `Coasting · next burn in ${formatDuration(next.start)} for ${formatDuration(next.duration)}`;
};

/**
 * What the weapons are doing, e.g. "Firing 1 of 1 · 500 MW", "Firing 2 of 2 · 412 slugs left" or
 * "Out of range · reach 165,000 km".
 */
const describeWeapons = (weapons: WeaponsObservation): string => {
  const { lasers, particleBeams, kineticGuns, launchers, ammunition, target, mode } = weapons;
  const beams = [...lasers, ...particleBeams];
  const all = [...beams, ...kineticGuns];
  if (all.length + launchers.length === 0) return 'No weapons';
  if ([...all, ...launchers].every((w) => w.integrity === 0)) return 'All weapons lost';
  if (all.length === 0) return 'Missiles only · launch by order';
  if (mode === 'hold-fire') return target ? 'Holding fire · enemy targeted' : 'Holding fire';
  if (!target) return 'No target';
  const working = [
    ...beams.filter((b) => b.integrity > 0),
    ...(ammunition.slugs > 0 ? kineticGuns.filter((g) => g.integrity > 0) : []),
  ];
  if (working.length === 0) return 'Out of slugs';
  const firing = all.filter((w) => w.firing);
  if (firing.length > 0) {
    const power = beams.reduce((total, b) => total + b.beamPower, 0);
    const parts = [`Firing ${firing.length} of ${all.length}`];
    if (power > 0) parts.push(formatMW(power));
    if (kineticGuns.some((g) => g.firing)) {
      parts.push(`${ammunition.slugs.toLocaleString('en-GB')} slugs left`);
    }
    return parts.join(' · ');
  }
  const ranged = weapons.readiness.filter(
    (weapon) => weapon.rangeKind === 'effective' && weapon.status !== 'lost',
  );
  if (ranged.length > 0 && ranged.every((weapon) => weapon.inRange === false)) {
    return `Out of range · reach ${formatKm(Math.max(...ranged.map((weapon) => weapon.range ?? 0)))}`;
  }
  return 'No weapons firing · see individual statuses';
};

/**
 * What the lasers' and neutral particle beams' shots are doing, taken together: how many are
 * ready, how long until the next is, and what the order to hold them means.
 */
const describeShots = (shots: readonly ShotObservation[], held: boolean): string => {
  const ready = shots.filter((shot) => shot.ready).length;
  const waits = shots.flatMap((shot) =>
    !shot.ready && !shot.loosing && shot.timeToReady !== null ? [shot.timeToReady] : [],
  );
  const next =
    ready === shots.length
      ? ''
      : waits.length > 0
        ? ` · next ready in ${formatDuration(Math.min(...waits))}`
        : shots.some((shot) => shot.loosing)
          ? ''
          : ' · not charging';
  const order = held
    ? 'Shots are held once charged, until this order is lifted'
    : 'Each shot fires as soon as it is charged, firing freely with the enemy in range';
  // A shot lands no harder from closer than this; the nearest such range of the ship's weapons.
  const full = `full strength within ${formatKm(Math.min(...shots.map((shot) => shot.fullStrengthRange)))}`;
  return `${ready} of ${shots.length} shot${shots.length === 1 ? '' : 's'} ready${next} · ${full} · ${order}`;
};

const WEAPON_STATUS_TEXT: Readonly<Record<WeaponReadiness['status'], string>> = {
  lost: 'Lost',
  'no-target': 'No target selected',
  'hold-fire': 'Holding fire',
  'no-ammunition': 'No ammunition in working magazines',
  'no-power': 'No power in last step',
  'no-solution': 'No interception solution',
  'heat-limited': 'Heat limits firing',
  'waiting-range': 'Waiting for range',
  firing: 'Firing in last step',
  charging: 'Charging / firing in last step',
  'charging-shot': 'Charging shot',
  'holding-shot': 'Shot held by order',
  'awaiting-step': 'Awaiting simulation step',
  'by-order': 'Launch by order',
  reloading: 'Reloading',
  defensive: 'Defensive weapon',
};

/** The simulation supplies reach and eligibility; this only formats what the captain knows. */
const describeWeaponRange = (weapon: WeaponReadiness, longRangeSlugs: boolean): string => {
  const name = `${COMPONENT_TEXT[weapon.kind]} · ${SECTION_TEXT[weapon.section]} mount ${weapon.mount + 1}${weapon.missile ? ` · ${weapon.missile}` : ''}`;
  const range =
    weapon.range === null
      ? 'No missile reach available'
      : weapon.rangeKind === 'defensive'
        ? `Defensive · interception reach ${formatKm(weapon.range)}`
        : weapon.rangeKind === 'estimate'
          ? `${weapon.inRange === null ? 'No target' : weapon.inRange ? 'Within estimated reach' : 'Beyond estimated reach'} · estimate ${formatKm(weapon.range)}`
          : `${weapon.inRange === null ? 'No target' : weapon.inRange ? 'In range' : 'Out of range'} · ${weapon.kind === 'kinetic-gun' && !longRangeSlugs ? 'sure hits within' : 'effective'} ${formatKm(weapon.range)}`;
  const status =
    weapon.kind === 'kinetic-gun' && weapon.status === 'waiting-range' && !longRangeSlugs
      ? 'Holding slugs: the enemy could dodge them from further off'
      : weapon.charge !== undefined && weapon.status === 'heat-limited'
        ? 'Heat limits charging'
        : WEAPON_STATUS_TEXT[weapon.status];
  // A laser or a neutral particle beam also shows how far its shot has charged.
  const charging =
    weapon.status === 'charging-shot' ||
    weapon.status === 'no-power' ||
    weapon.status === 'heat-limited';
  const shot =
    weapon.charge === undefined || weapon.status === 'lost' || weapon.status === 'firing'
      ? ''
      : charging
        ? ` · ${Math.floor(weapon.charge * 100)}% charged`
        : ' · Shot ready';
  return `${name} · ${range} · ${status}${shot}`;
};

/** The missile designs the ship carries in a role, and how many of them are left. */
const missilesIn = (weapons: WeaponsObservation, role: MissileRole) => {
  const designs: readonly MissileDesignObservation[] = weapons.ammunition.missileDesigns.filter(
    (d) => d.role === role,
  );
  return { designs, left: designs.reduce((n, d) => n + d.missiles, 0) };
};

/**
 * What the launchers are doing with anti-ship missiles, e.g. "Launching · 2 to go · 10 missiles
 * left" or "12 missiles ready · reach 52,960 km".
 */
const describeLaunch = (weapons: WeaponsObservation): string => {
  const { launchers, salvo } = weapons;
  if (launchers.length === 0) return 'No launchers';
  if (launchers.every((l) => l.integrity === 0)) return 'Launchers lost';
  const { designs, left } = missilesIn(weapons, 'anti-ship');
  if (designs.length === 0) return 'No anti-ship missiles';
  const missiles = `${left.toLocaleString('en-GB')} missiles`;
  if (salvo && !targetsMissile(salvo.target)) {
    return `Launching · ${salvo.remaining.toLocaleString('en-GB')} to go · ${missiles} left`;
  }
  if (left === 0) return 'Out of missiles';
  const reach = Math.max(0, ...designs.map((m) => m.reach));
  return `${missiles} ready · reach ${formatKm(reach)}`;
};

/**
 * What the anti-missile missiles are doing, e.g. "Automatic · 2 in flight · 14 left" or
 * "By order only · launching at missile 7 · 16 left".
 */
const describeAntiMissile = (weapons: WeaponsObservation): string => {
  const { launchers, salvo, antiMissile } = weapons;
  const { designs, left } = missilesIn(weapons, 'anti-missile');
  if (designs.length === 0) return 'No anti-missile missiles';
  if (launchers.every((l) => l.integrity === 0)) return 'Launchers lost';
  const parts = [antiMissile.automatic ? 'Automatic' : 'By order only'];
  if (salvo && typeof salvo.target !== 'string') {
    parts.push(`launching at missile ${salvo.target.munition}`);
  }
  if (antiMissile.engagements.length > 0) parts.push(`${antiMissile.engagements.length} in flight`);
  parts.push(left === 0 ? 'none left' : `${left.toLocaleString('en-GB')} left`);
  return parts.join(' · ');
};

/**
 * The enemy missile aimed at the ship that is nearest to it and none of its anti-missile missiles
 * is after yet, if any.
 */
const nearestIncoming = (observation: SideObservation): MissileObservation | null => {
  const ship = observation.ownShip;
  const engaged = new Set(ship.weapons.antiMissile.engagements.map((e) => e.target));
  let nearest: MissileObservation | null = null;
  for (const munition of observation.munitions) {
    if (munition.kind !== 'missile' || munition.target !== ship.sideId) continue;
    if (engaged.has(munition.id)) continue;
    if (
      !nearest ||
      distance(munition.position, ship.position) < distance(nearest.position, ship.position)
    ) {
      nearest = munition;
    }
  }
  return nearest;
};

/**
 * What the point defence is doing, e.g. "Firing on 2 missiles · 3,960 rounds left",
 * "Firing on enemy ship · 3,960 rounds left" or "Ready · reach 25 km · 3 shot down".
 */
const describePointDefence = (weapons: WeaponsObservation): string => {
  const { pointDefence, ammunition, intercepts } = weapons;
  if (pointDefence.length === 0) return 'No point defence';
  if (pointDefence.every((g) => g.integrity === 0)) return 'Point defence lost';
  if (ammunition.rounds === 0) return 'Out of rounds';
  const left = `${ammunition.rounds.toLocaleString('en-GB')} rounds left`;
  const missiles = new Set(
    pointDefence.flatMap((g) => (g.engaging?.kind === 'missile' ? [g.engaging.munition] : [])),
  ).size;
  if (missiles > 0)
    return `Firing on ${missiles} ${missiles === 1 ? 'missile' : 'missiles'} · ${left}`;
  if (pointDefence.some((g) => g.engaging?.kind === 'ship'))
    return `Firing on enemy ship · ${left}`;
  const reach = Math.max(
    ...pointDefence.filter((g) => g.integrity > 0).map((g) => g.effectiveRange),
  );
  return `Ready · reach ${formatKm(reach)} · ${intercepts.toLocaleString('en-GB')} shot down`;
};

/** The captain's orders to their own ship. Orders can be given while running or paused. */
export const createOrdersPanel = (giveOrder: (order: Order) => void) => {
  const pointAtEnemy = button('Point at enemy');
  const pointAway = button('Point away');
  const azimuth = numberInput('Azimuth °', 0, { min: '-180', max: '180', step: '1' });
  const elevation = numberInput('Elevation °', 0, { min: '-90', max: '90', step: '1' });
  const pointCustom = button('Point along');
  const attitudeState = el('p', { className: 'order-state' });
  // Rolling spreads incoming beams around the armour; the button toggles it.
  const roll = button('Roll');
  let rolling = false;
  const rollState = el('p', { className: 'order-state', attrs: { 'aria-label': 'Roll state' } });

  const throttle = numberInput('Throttle %', 100, { min: '0', max: '100', step: '1' });
  const duration = numberInput('Duration s', 60, { min: '0', step: '1' });
  const startBurn = button('Burn');
  const cutDrive = button('Cut drive');
  const burnState = el('p', { className: 'order-state' });

  const range = numberInput('Range km', 100_000, { min: '1', step: '1000' });
  const goalButtons = {
    close: button('Close'),
    hold: button('Hold'),
    open: button('Open'),
    'match-velocity': button('Match velocity'),
  } satisfies Record<ManoeuvreGoal, HTMLButtonElement>;
  const manual = button('Manual');
  const manoeuvreState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Manoeuvre state' },
  });
  const planState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Manoeuvre plan' },
  });

  // Withdrawal cannot be taken back, so it takes a second click to confirm.
  const withdraw = button('Withdraw');
  let withdrawArmed = false;
  const disarmWithdraw = () => {
    withdrawArmed = false;
    withdraw.textContent = 'Withdraw';
  };
  withdraw.addEventListener('click', () => {
    if (!withdrawArmed) {
      withdrawArmed = true;
      withdraw.textContent = 'Confirm withdrawal';
      return;
    }
    disarmWithdraw();
    giveOrder({ type: 'withdraw' });
  });
  withdraw.addEventListener('blur', disarmWithdraw);
  const withdrawState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Withdrawal state' },
  });
  const refusal = el('p', {
    className: 'order-state order-refusal',
    attrs: { 'aria-label': 'Order refused', role: 'status' },
  });

  // Each system keeps its own control; selecting a priority moves it in the full ranking.
  let priorities: readonly PowerSystem[] = DEFAULT_PRIORITIES;
  const movePriority = (system: PowerSystem, rank: number) => {
    const next = [...priorities];
    next.splice(next.indexOf(system), 1);
    next.splice(rank, 0, system);
    giveOrder({ type: 'power', priorities: next });
    priorities = next;
    labelPriorityRows();
  };
  const labelPriorityRows = () => {
    priorityRows.forEach((row) => {
      row.priority.value = String(priorities.indexOf(row.system));
    });
  };
  const priorityRows = POWER_SYSTEMS.map((system) => {
    const name = el('span', { className: 'priority-name', text: SYSTEM_TEXT[system] });
    const share = el('span', { className: 'priority-share' });
    const supply = el('progress', {
      attrs: { max: '1', value: '0', 'aria-label': `${SYSTEM_TEXT[system]} power supplied` },
    });
    const priority = el(
      'select',
      { attrs: { 'aria-label': `${SYSTEM_TEXT[system]} priority` } },
      ...POWER_SYSTEMS.map((_, rank) =>
        el('option', {
          text: `${rank + 1}${rank === 0 ? ' · First' : rank === POWER_SYSTEMS.length - 1 ? ' · Last' : ''}`,
          attrs: { value: String(rank) },
        }),
      ),
    );
    priority.addEventListener('change', () => {
      movePriority(system, Number(priority.value));
    });
    return {
      system,
      share,
      supply,
      priority,
      element: el(
        'li',
        {},
        el('label', { className: 'priority-heading' }, name, priority),
        supply,
        share,
      ),
    };
  });
  const priorityList = el(
    'ol',
    { className: 'priority-list', attrs: { 'aria-label': 'Power priorities' } },
    ...priorityRows.map((row) => row.element),
  );

  const deployRadiators = button('Deploy radiators');
  const retractRadiators = button('Retract radiators');

  const raiseShields = button('Shields up');
  const lowerShields = button('Shields down');
  raiseShields.addEventListener('click', () => {
    giveOrder({ type: 'shields', raised: true });
  });
  lowerShields.addEventListener('click', () => {
    giveOrder({ type: 'shields', raised: false });
  });
  const shieldsState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Shields state' },
  });
  const shieldsProtection = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Shield protection' },
  });
  const shieldsTiming = el('p', {
    className: 'order-state',
    text: 'Orders apply while paused; protection updates when the battle advances.',
  });

  const targetEnemy = button('Target enemy');
  const noTarget = button('No target');
  const fireFreely = button('Fire freely');
  const holdFire = button('Hold fire');
  const longRangeSlugs = button('Long-range slugs');
  const holdShots = button('Hold shots');
  const shotState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Shots' },
  });
  const slugReachState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Slug reach' },
  });
  const weaponsState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Weapons state' },
  });
  const targetSeparation = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Weapon target separation' },
  });
  const weaponRanges = el('div', { attrs: { role: 'list', 'aria-label': 'Weapon ranges' } });
  let rangeLines = '';
  const aimSelect = el('select', { attrs: { 'aria-label': 'Aim at' } });
  const aimField = el('label', { className: 'field' }, el('span', { text: 'Aim at' }), aimSelect);
  /** The parts on offer to aim at, by option value, as last shown. */
  let aims = new Map<string, AimPoint | null>();
  const salvoSize = numberInput('Missiles', 2, { min: '1', step: '1' });
  const launch = button('Launch');
  const callOff = button('Call off');
  const launchState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Launch state' },
  });
  const automaticDefence = button('Automatic');
  const byOrderOnly = button('By order only');
  const launchAtNearest = button('Launch at nearest missile');
  const antiMissileState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Anti-missile state' },
  });
  automaticDefence.addEventListener('click', () => {
    giveOrder({ type: 'anti-missile', automatic: true });
  });
  byOrderOnly.addEventListener('click', () => {
    giveOrder({ type: 'anti-missile', automatic: false });
  });
  // The incoming missile the button launches at, as of the latest update.
  let nearest: number | null = null;
  launchAtNearest.addEventListener('click', () => {
    if (nearest === null) return;
    giveOrder({ type: 'launch', target: { munition: nearest }, missiles: 1 });
  });
  const pointDefenceButtons = {
    missiles: button('Missiles only'),
    'missiles-then-ship': button('Missiles, then ship'),
  } satisfies Record<PointDefencePriority, HTMLButtonElement>;
  for (const [priority, priorityButton] of Object.entries(pointDefenceButtons)) {
    priorityButton.addEventListener('click', () => {
      giveOrder({ type: 'point-defence', priority: priority as PointDefencePriority });
    });
  }
  const pointDefenceState = el('p', {
    className: 'order-state',
    attrs: { 'aria-label': 'Point defence state' },
  });
  // The latest weapons order and contact, so each button changes only its own part.
  let weapons: {
    target: string | null;
    mode: FireMode;
    aim: AimPoint | null;
    longRangeSlugs: boolean;
    holdShots: boolean;
  } = {
    target: null,
    mode: 'hold-fire',
    aim: null,
    longRangeSlugs: false,
    holdShots: false,
  };
  let enemy: string | null = null;
  /** A weapons order, keeping the aim ordered while the sensors still make that part out. */
  const giveWeapons = (target: string | null, mode: FireMode, aim = weapons.aim) => {
    const kept = target !== null && aim !== null && aims.has(aimValue(aim)) ? { aim } : {};
    giveOrder({ type: 'weapons', target, mode, ...kept });
  };
  targetEnemy.addEventListener('click', () => {
    giveWeapons(enemy, weapons.mode);
  });
  noTarget.addEventListener('click', () => {
    giveWeapons(null, weapons.mode);
  });
  fireFreely.addEventListener('click', () => {
    giveWeapons(weapons.target ?? enemy, 'fire-freely');
  });
  holdFire.addEventListener('click', () => {
    giveWeapons(weapons.target, 'hold-fire');
  });
  longRangeSlugs.addEventListener('click', () => {
    const kept =
      weapons.target !== null && weapons.aim !== null && aims.has(aimValue(weapons.aim))
        ? { aim: weapons.aim }
        : {};
    giveOrder({
      type: 'weapons',
      target: weapons.target,
      mode: weapons.mode,
      longRangeSlugs: !weapons.longRangeSlugs,
      ...kept,
    });
  });
  holdShots.addEventListener('click', () => {
    const kept =
      weapons.target !== null && weapons.aim !== null && aims.has(aimValue(weapons.aim))
        ? { aim: weapons.aim }
        : {};
    giveOrder({
      type: 'weapons',
      target: weapons.target,
      mode: weapons.mode,
      holdShots: !weapons.holdShots,
      ...kept,
    });
  });
  aimSelect.addEventListener('change', () => {
    giveWeapons(weapons.target ?? enemy, weapons.mode, aims.get(aimSelect.value) ?? null);
  });
  launch.addEventListener('click', () => {
    const missiles = salvoSize.input.valueAsNumber;
    if (!enemy || !(Number.isInteger(missiles) && missiles > 0)) return;
    giveOrder({ type: 'launch', target: enemy, missiles });
  });
  callOff.addEventListener('click', () => {
    if (!enemy) return;
    giveOrder({ type: 'launch', target: enemy, missiles: 0 });
  });

  deployRadiators.addEventListener('click', () => {
    giveOrder({ type: 'radiators', deployed: true });
  });
  retractRadiators.addEventListener('click', () => {
    giveOrder({ type: 'radiators', deployed: false });
  });
  pointAtEnemy.addEventListener('click', () => {
    giveOrder({ type: 'attitude', mode: 'enemy' });
  });
  roll.addEventListener('click', () => {
    giveOrder({ type: 'roll', rolling: !rolling });
  });
  pointAway.addEventListener('click', () => {
    giveOrder({ type: 'attitude', mode: 'away' });
  });
  pointCustom.addEventListener('click', () => {
    const az = azimuth.input.valueAsNumber * DEGREES;
    const up = elevation.input.valueAsNumber * DEGREES;
    if (!Number.isFinite(az) || !Number.isFinite(up)) return;
    giveOrder({
      type: 'attitude',
      mode: 'direction',
      direction: vec3(Math.cos(up) * Math.cos(az), Math.cos(up) * Math.sin(az), Math.sin(up)),
    });
  });
  startBurn.addEventListener('click', () => {
    const t = throttle.input.valueAsNumber / 100;
    const d = duration.input.valueAsNumber;
    if (!(t >= 0 && t <= 1 && d >= 0)) return;
    giveOrder({ type: 'burn', throttle: t, duration: d });
  });
  cutDrive.addEventListener('click', () => {
    giveOrder({ type: 'burn', throttle: 0, duration: 0 });
  });
  for (const goal of ['close', 'hold', 'open'] as const) {
    goalButtons[goal].addEventListener('click', () => {
      const km = range.input.valueAsNumber;
      if (!(km > 0)) return;
      giveOrder({ type: 'manoeuvre', goal, range: km * 1000 });
    });
  }
  goalButtons['match-velocity'].addEventListener('click', () => {
    giveOrder({ type: 'manoeuvre', goal: 'match-velocity' });
  });
  manual.addEventListener('click', () => {
    giveOrder({ type: 'manoeuvre', goal: 'none' });
  });

  const radiatorsSection = el(
    'div',
    {},
    el('h3', { text: 'Radiators' }),
    el('div', { className: 'order-row' }, deployRadiators, retractRadiators),
  );
  const shieldsSection = el(
    'div',
    {},
    el('h3', { text: 'Shields' }),
    el('div', { className: 'order-row' }, raiseShields, lowerShields),
    shieldsState,
    shieldsProtection,
    shieldsTiming,
  );
  const missilesSection = el(
    'div',
    {},
    el('h3', { text: 'Anti-ship missiles' }),
    el('div', { className: 'order-row' }, salvoSize.element, launch, callOff),
    launchState,
  );
  const antiMissileSection = el(
    'div',
    {},
    el('h3', { text: 'Anti-missile missiles' }),
    el('div', { className: 'order-row' }, automaticDefence, byOrderOnly, launchAtNearest),
    antiMissileState,
  );
  const pointDefenceSection = el(
    'div',
    {},
    el('h3', { text: 'Point defence' }),
    el(
      'div',
      { className: 'order-row' },
      pointDefenceButtons.missiles,
      pointDefenceButtons['missiles-then-ship'],
    ),
    pointDefenceState,
  );
  const slugControls = el(
    'div',
    {},
    el('div', { className: 'order-row' }, longRangeSlugs),
    slugReachState,
  );
  const shotControls = el('div', {}, el('div', { className: 'order-row' }, holdShots), shotState);
  const weaponsSection = el(
    'div',
    {},
    el('h3', { text: 'Weapons' }),
    targetSeparation,
    weaponRanges,
    el('p', {
      className: 'order-state',
      text: `Effective range is fire control's cutoff, not a hit or damage guarantee. Missile reach estimates ${formatDuration(MISSILE_REACH_TIME)} at boost speed; target motion and manoeuvres matter, and launches beyond it are allowed. Firing and power describe the last simulation step.`,
    }),
    el('div', { className: 'order-row' }, targetEnemy, noTarget),
    el('div', { className: 'order-row' }, fireFreely, holdFire),
    shotControls,
    slugControls,
    el('div', { className: 'order-row' }, aimField),
    weaponsState,
    missilesSection,
  );
  const navigationElement = el(
    'section',
    { className: 'panel', attrs: { 'aria-label': 'Orders' } },
    el('h2', { text: 'Orders' }),
    el('h3', { text: 'Attitude' }),
    el('div', { className: 'order-row' }, pointAtEnemy, pointAway),
    el('div', { className: 'order-row' }, azimuth.element, elevation.element, pointCustom),
    attitudeState,
    el('div', { className: 'order-row' }, roll),
    rollState,
    el('h3', { text: 'Burn' }),
    el('div', { className: 'order-row' }, throttle.element, duration.element),
    el('div', { className: 'order-row' }, startBurn, cutDrive),
    burnState,
    el('h3', { text: 'Manoeuvre' }),
    el('div', { className: 'order-row' }, range.element),
    el(
      'div',
      { className: 'order-row' },
      goalButtons.close,
      goalButtons.hold,
      goalButtons.open,
      goalButtons['match-velocity'],
      manual,
    ),
    manoeuvreState,
    planState,
  );
  const powerElement = el(
    'section',
    { className: 'panel', attrs: { 'aria-label': 'Power orders' } },
    el('h3', { text: 'Power' }),
    el('p', {
      className: 'order-state',
      text: 'Power is supplied in priority order, first to last. Systems ahead of Capacitors may also draw stored energy; those after it use reactor power only. Bars show supply as a share of demand on the last step.',
    }),
    priorityList,
    radiatorsSection,
  );
  const weaponsElement = el(
    'section',
    { className: 'panel', attrs: { 'aria-label': 'Weapons orders' } },
    shieldsSection,
    weaponsSection,
    antiMissileSection,
    pointDefenceSection,
  );
  const messagesElement = el('div', {}, withdrawState, refusal);
  const element = el('div', {}, messagesElement, navigationElement, powerElement, weaponsElement);

  return {
    element,
    navigationElement,
    powerElement,
    weaponsElement,
    messagesElement,
    withdrawButton: withdraw,
    /** Shows why the battle refused the latest order. */
    refused(reason: string) {
      refusal.textContent = reason;
    },
    update(observation: SideObservation) {
      const ship = observation.ownShip;
      const poweredWeapons = hasPoweredWeapons(ship);
      const antiShipMissiles = missilesIn(ship.weapons, 'anti-ship').designs.length > 0;
      radiatorsSection.hidden = !hasEquipment(ship, 'radiator');
      shieldsSection.hidden = ship.shields.shields.length === 0;
      missilesSection.hidden = !antiShipMissiles || ship.weapons.launchers.length === 0;
      antiMissileSection.hidden =
        missilesIn(ship.weapons, 'anti-missile').designs.length === 0 ||
        ship.weapons.launchers.length === 0;
      pointDefenceSection.hidden = ship.weapons.pointDefence.length === 0;
      weaponsSection.hidden =
        !poweredWeapons && !hasEquipment(ship, 'point-defence') && !antiShipMissiles;
      const { attitude, manoeuvre } = ship;
      attitudeState.textContent = manoeuvre
        ? 'Set by the manoeuvre'
        : !attitude
          ? 'Holding attitude'
          : attitude.mode === 'enemy'
            ? 'Pointing at enemy'
            : attitude.mode === 'away'
              ? 'Pointing away from enemy'
              : 'Pointing along set direction';
      setPressed(pointAtEnemy, attitude?.mode === 'enemy');
      setPressed(pointAway, attitude?.mode === 'away');
      setPressed(pointCustom, attitude?.mode === 'direction');
      rolling = ship.rolling;
      setPressed(roll, rolling);
      rollState.textContent = rolling
        ? 'Rolling: beams spread around the armour; own beams fire at half power'
        : 'Not rolling';
      burnState.textContent = ship.burn
        ? `Burning at ${Math.round(ship.burn.throttle * 100)}% · ${Math.ceil(ship.burn.remaining)} s left`
        : manoeuvre
          ? 'Set by the manoeuvre'
          : 'Drive off';
      for (const [goal, goalButton] of Object.entries(goalButtons)) {
        setPressed(goalButton, manoeuvre?.goal === goal);
      }
      setPressed(manual, !manoeuvre);
      manoeuvreState.textContent = manoeuvre ? describeGoal(manoeuvre) : 'Manual control';
      planState.textContent = manoeuvre
        ? `${describePlan(manoeuvre)}${ship.reserveWarning ? ' · Δv near reserve' : ''}`
        : '';
      // Pressed once the withdrawal is ordered, not while a first click waits for confirmation;
      // it cannot be taken back, so the button is then disabled.
      // Adrift, the ship has no drive to withdraw with.
      withdraw.disabled = ship.withdrawing || ship.adrift || observation.outcome !== null;
      setPressed(withdraw, ship.withdrawing);
      const enemyWithdrawing = observation.contacts.some((c) => c.withdrawing);
      withdrawState.textContent = ship.withdrawing
        ? 'Withdrawing: burning away from the enemy'
        : ship.adrift
          ? 'Adrift: no drive to withdraw with'
          : enemyWithdrawing
            ? 'Enemy withdrawing: fire on it, but no pursuit'
            : ship.reserveWarning
              ? `Δv near the ${formatKmPerS(ship.reserve)} reserve`
              : `Reserve ${formatKmPerS(ship.reserve)}`;

      priorities = ship.power.priorities;
      labelPriorityRows();
      priorityRows.forEach((row) => {
        const { system } = row;
        row.element.hidden =
          system === 'shields'
            ? ship.shields.shields.length === 0
            : system === 'weapons'
              ? !poweredWeapons
              : system === 'capacitors'
                ? !hasEquipment(ship, 'capacitor')
                : false;
        const { demand, supplied } = ship.power.systems[system];
        row.share.textContent =
          demand > 0
            ? `${formatMW(supplied)} / ${formatMW(demand)} · ${formatPercent(supplied / demand)} supplied`
            : 'No demand';
        row.supply.value = demand > 0 ? Math.min(1, supplied / demand) : 0;
        row.supply.setAttribute('aria-valuetext', row.share.textContent);
        row.element.classList.toggle('power-shortfall', supplied < demand);
      });
      const deploying = ship.heat.radiatorDeploymentRemaining > 0;
      setPressed(deployRadiators, ship.heat.radiatorsDeployed || deploying);
      setPressed(retractRadiators, !ship.heat.radiatorsDeployed && !deploying);
      const shielded = ship.shields.shields.length > 0;
      const workingShields = ship.shields.shields.some((shield) => shield.integrity > 0);
      const shieldReason = workingShields
        ? null
        : shielded
          ? 'All shields lost'
          : 'No shields installed';
      setAvailability(raiseShields, shieldReason);
      setAvailability(lowerShields, shieldReason);
      shieldsState.textContent = workingShields
        ? ship.shields.raised
          ? 'Shields raised'
          : 'Shields lowered'
        : shielded
          ? 'Shields unavailable · all lost'
          : 'Shields unavailable · none installed';
      setPressed(raiseShields, workingShields && ship.shields.raised);
      setPressed(lowerShields, workingShields && !ship.shields.raised);
      shieldsProtection.hidden = !workingShields;
      shieldsTiming.hidden = !workingShields;
      const damagedShields = ship.shields.shields.some((shield) => shield.integrity < 1);
      shieldsProtection.textContent = ship.shields.raised
        ? `Protection last step: ${formatPercent(ship.shields.powered)} power${damagedShields ? ' · damaged shields' : ''}`
        : 'No protection while lowered';

      weapons = {
        target: ship.weapons.target,
        mode: ship.weapons.mode,
        aim: ship.weapons.aim,
        longRangeSlugs: ship.weapons.longRangeSlugs,
        holdShots: ship.weapons.holdShots,
      };
      const shots = [...ship.weapons.lasers, ...ship.weapons.particleBeams].flatMap((weapon) =>
        weapon.shot && weapon.integrity > 0 ? [weapon.shot] : [],
      );
      shotControls.hidden = shots.length === 0;
      setPressed(holdShots, weapons.holdShots);
      if (shots.length > 0) shotState.textContent = describeShots(shots, weapons.holdShots);
      const guns = ship.weapons.kineticGuns;
      slugControls.hidden = guns.length === 0;
      setPressed(longRangeSlugs, weapons.longRangeSlugs);
      if (guns.length > 0) {
        const sure = formatKm(Math.max(...guns.map((gun) => gun.sureRange)));
        slugReachState.textContent = weapons.longRangeSlugs
          ? `Slugs fire out to ${formatKm(Math.max(...guns.map((gun) => gun.effectiveRange)))}; a moving enemy can dodge any fired from beyond ${sure}`
          : `Slugs are held until the enemy is within ${sure}, too close to dodge them`;
      }
      enemy = observation.contacts[0]?.sideId ?? null;
      // Offer the parts the sensors make out, rebuilding the list only when it changes.
      const offered = aimOptions(observation.contacts[0]);
      const values = offered.map(({ aim }) => aimValue(aim));
      if (values.join() !== [...aims.keys()].join()) {
        aims = new Map(offered.map(({ aim }) => [aimValue(aim), aim]));
        aimSelect.replaceChildren(
          ...offered.map(({ aim, text }) =>
            el('option', { text, attrs: { value: aimValue(aim) } }),
          ),
        );
      }
      // An aim not made out any more shows as the whole ship, which the weapons fall back on.
      const shown = aimValue(weapons.aim);
      aimSelect.value = aims.has(shown) ? shown : 'whole';
      setPressed(targetEnemy, weapons.target !== null);
      setPressed(noTarget, weapons.target === null);
      setPressed(fireFreely, weapons.mode === 'fire-freely');
      setPressed(holdFire, weapons.mode === 'hold-fire');
      weaponsState.textContent = describeWeapons(ship.weapons);
      targetSeparation.textContent =
        ship.weapons.targetRange === null
          ? 'No target selected'
          : `Separation to ${ship.weapons.target}: ${formatKm(ship.weapons.targetRange)}`;
      const lines = ship.weapons.readiness.map((weapon) =>
        describeWeaponRange(weapon, weapons.longRangeSlugs),
      );
      const nextLines = lines.join('\n');
      if (nextLines !== rangeLines) {
        rangeLines = nextLines;
        weaponRanges.replaceChildren(
          ...lines.map((text) =>
            el('p', {
              className: 'order-state',
              text,
              attrs: { role: 'listitem' },
            }),
          ),
        );
      }
      const canLaunch = ship.weapons.launchers.some((l) => l.integrity > 0);
      const { salvo } = ship.weapons;
      launch.disabled = !canLaunch || missilesIn(ship.weapons, 'anti-ship').left === 0;
      callOff.disabled = salvo === null;
      // Launch buttons are actions, not toggles: they only light up while their salvo flies.
      launch.classList.toggle('active', salvo !== null && !targetsMissile(salvo.target));
      launchState.textContent = describeLaunch(ship.weapons);
      const antiMissiles = missilesIn(ship.weapons, 'anti-missile');
      const missileDefenceReason =
        antiMissiles.designs.length === 0
          ? 'No anti-missile missiles installed'
          : ship.weapons.launchers.length === 0
            ? 'No launchers installed'
            : !canLaunch
              ? 'All launchers lost'
              : null;
      const defending = missileDefenceReason === null;
      setAvailability(automaticDefence, missileDefenceReason);
      setAvailability(byOrderOnly, missileDefenceReason);
      setPressed(automaticDefence, defending && ship.weapons.antiMissile.automatic);
      setPressed(byOrderOnly, defending && !ship.weapons.antiMissile.automatic);
      nearest = nearestIncoming(observation)?.id ?? null;
      setAvailability(
        launchAtNearest,
        missileDefenceReason ??
          (antiMissiles.left === 0
            ? 'No anti-missile missiles remaining'
            : nearest === null
              ? 'No unengaged incoming missile'
              : null),
      );
      launchAtNearest.classList.toggle(
        'active',
        salvo !== null && typeof salvo.target !== 'string',
      );
      antiMissileState.textContent = missileDefenceReason ?? describeAntiMissile(ship.weapons);
      const pointDefenceReason =
        ship.weapons.pointDefence.length === 0
          ? 'No point defence installed'
          : ship.weapons.pointDefence.some((gun) => gun.integrity > 0)
            ? null
            : 'All point defence lost';
      const defended = pointDefenceReason === null;
      for (const [priority, priorityButton] of Object.entries(pointDefenceButtons)) {
        setAvailability(priorityButton, pointDefenceReason);
        setPressed(priorityButton, defended && ship.weapons.pointDefencePriority === priority);
      }
      pointDefenceState.textContent = pointDefenceReason ?? describePointDefence(ship.weapons);
    },
  };
};
