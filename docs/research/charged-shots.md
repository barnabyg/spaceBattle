# Charged shots for lasers and neutral particle beams

## Why

Lasers and neutral particle beams fired a steady beam for as long as a target was in range, so a
ranged weapon was on almost all the time. The aim is for one firing to be an event: a ranged beam
weapon charges for about an hour and fires one heavy shot, the approach between shots is the
drama, and the fight is settled close in. A throwaway prototype
([#155](https://github.com/barnabyg/spaceBattle/pull/155)) showed the rhythm worked and that
battles still reached results; this note records the rule as built and what it does to balance.

An earlier attempt ([#77](https://github.com/barnabyg/spaceBattle/issues/77), see
[charged lasers](charged-lasers.md)) charged for 15 seconds, which under time compression still
read as constant fire, and was dropped when armour began shedding beams by glowing
([armour glow](armour-glow.md)).

## The rule

| Number                | Value    | What it sets                                                  |
| --------------------- | -------- | ------------------------------------------------------------- |
| Charge time           | 3,600 s  | A shot holds an hour of the weapon's beam power               |
| Burn time             | 10 s     | A full shot leaves at 360 times that power                    |
| Dispersion            | 20       | A shot lands over 20 times the tightest spot's area           |
| Narrowest spot        | 20 m     | Its radius never falls below this, however close the target   |
| Useful shot intensity | 18 MW/m² | Where fire control stops firing: the weapon's effective range |

- A laser or a neutral particle beam charges whenever it has room, whatever its orders, at its
  rated electrical input, slowed by low power, heat and damage. Its losses become heat as it
  charges; the shot itself leaves without heating the ship. Ships arrive charged.
- Firing freely at a target in range, it fires a full shot unless the ship holds its shots.
  Holding fire or losing the target or the range interrupts a shot, which keeps what charge it
  has left and must fill again.
- A damaged weapon holds less in proportion; what no longer fits is lost with it.
- Charged particle beams, kinetic guns and launchers are unchanged. Armour still sheds by glowing,
  for the seconds a shot lands.
- Design data is unchanged: `beamPower` is now the power a weapon charges its shot with. The
  dispersion and the useful intensity were chosen together so that every weapon's effective range
  is what it was.

For the 500 MW laser, whose shot is 1,800 GJ:

| Range           | Intensity | Ablative armour burned | Share landing on a frigate's nose |
| --------------- | --------- | ---------------------- | --------------------------------- |
| Edge of reach   | 18 MW/m²  | 3 mm                   | 1.4%                              |
| 0.5 of reach    | 72 MW/m²  | 13 mm                  | 6%                                |
| 0.35 and closer | 143 MW/m² | 26 mm                  | 11%                               |

### Why a narrowest spot

Without it a shot's intensity rises with the inverse square of the range without limit. At a
tenth of a laser's reach a shot landed at 1.8 GW/m² and all 1,800 GJ of it fell on the target,
which wrecks any section of any ship. Battles then turned on who fired first from point blank:
tier 1 beat tier 2 by 24 battles to 6, and a frigate's single laser killed as surely as a
battleship's two. With the spot never narrower than 20 m, a shot at its strongest burns about half
a frigate's nose armour and puts about a tenth of its energy into the ship, so it takes several,
or close-in weapons, to finish a ship.

### When a computer captain fires

A low-skill captain fires each shot as soon as it is charged. Medium and high captains hold a
charged shot while the enemy closes, to fire once it is within full strength, unless the wait
would cost a shot: they reckon how many more they could charge before the ships pass at their
present closing speed, and fire at once if holding would leave them one fewer.

Two simpler rules were tried and lost to firing at will, because a held shot delays every shot
after it:

- "Hold until 0.3 of reach" lost all 6 high-against-low Lance battles: the low-skill captain got
  three shots in before the pass to the other's two.
- "Hold while the stronger shot is worth more than the share of an hour spent waiting" lost the
  same way.

A captain on an attack run also no longer turns back for worn armour or a failing sensor or drive
when every laser and neutral particle beam the enemy is known to have has just fired, no charged
particle beam bars the way, and it will be within its own reach before any is charged again.

## Effect on battles

Every pair of different hand-made designs fought once head-on, the computer commanding both, on
seeds 1, 7 and 42. Before is `main` with steady beams.

|                               | Before        | After              |
| ----------------------------- | ------------- | ------------------ |
| Battles without a result      | 0 / 0 / 1     | 0 / 0 / 0          |
| Mean time to a result         | 4.2 h         | 4.7 h to 4.8 h     |
| Winners changed by the rule   |               | 14 / 15 / 13 of 55 |
| Winners changed by seed alone | 3 and 5 of 55 |                    |

A ship with lasers or a neutral particle beam fires about four shots in a battle, the first about
an hour and a half in.

Wins out of 10 on each seed:

| Design  | Before      | After     |
| ------- | ----------- | --------- |
| Quiver  | 2 / 1 / 2   | 7 / 8 / 7 |
| Sling   | 3 / 4 / 3   | 5 / 6 / 4 |
| Pyre    | 3 / 2 / 1   | 6 / 4 / 3 |
| Torch   | 2 / 2 / 2   | 4 / 4 / 4 |
| Needle  | 1 / 3 / 2   | 1 / 1 / 2 |
| Bastion | 5 / 5 / 5   | 4 / 3 / 4 |
| Rime    | 6 / 5 / 5   | 3 / 3 / 3 |
| Lance   | 2 / 2 / 3   | 0 / 0 / 0 |
| Rampart | 10 / 10 / 9 | 8 / 7 / 8 |
| Bulwark | 9 / 9 / 9   | 9 / 9 / 9 |
| Ward    | 7 / 7 / 7   | 7 / 7 / 7 |

Designs with missiles or a charged particle beam gain and those that relied on a steady laser
lose; the battleships hold. Ten pairings change the same way on all three seeds, among them
Quiver, a frigate, beating Ward, a battleship, and Lance, with one laser and a kinetic gun,
losing every pairing. The opening-pass scenario shows the same pattern (14 of 55 on seed 1).

### Campaign tiers

Tier 2's Brand and Aegis carried a shield as their one defence and lost to tier 1's gunboat and
missile boat, which their steady lasers used to burn down on the way in: tier 2 won 10 of the 18
tier battles and lost 8. Each now carries point defence in place of its shield, and tier 2 wins
all 18. Tiers 3 and 4 still beat the tier below by more than two to one.

### Skill

High against low skill in identical Lances, 10 battles each way, head-on: the high-skill captain
wins 12 of 20, where the batch test used to require at least 5 of 6. Both get the same three shots in on the way;
the high-skill captain's go into its enemy's engine section, as the low-skill one brakes
tail-first, but the pass that follows is fought with kinetic guns at point blank, where either
reactor may go first.

## Limits

- Lance wins no pairing, and Quiver beats a battleship. The hand-made designs have not been
  retuned for shots.
- The energy a shot holds has no mass of its own. By the capacitors' 2 MJ/kg, 1,800 GJ would be
  900 t; the weapon is taken to hold it at far higher density, and nothing happens to that energy
  when a charged weapon is wrecked beyond its being lost.
- A coolant shield carries off a fixed power, so it takes a small share of a shot.
- The share of a shot that lands depends on the size of the part struck against the 20 m spot, so
  larger ships catch more of one, though they have more structure to lose.
