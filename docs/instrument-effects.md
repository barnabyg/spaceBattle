# Instrument effects

Both instrument images are drawn in hard sunlight: a ship shades itself, and a surface the sun
does not reach is close to black. Seen from its dark side a ship is brought up a little, as an
instrument's exposure would, so it never vanishes. Anything that gives off light (a drive flame,
a discharge, a hit, glowing armour, a nuclear burst) is brighter than a sunlit hull and spills
light around itself; a sunlit hull does not.

Shadows and that spill of light need a graphics card. Where the browser draws with the processor
instead (a virtual machine, a blocked driver, the automated browser tests in CI), both are left
out and the rest is drawn as before, so the battle keeps its frame rate. The instrument view's
`data-rendering` attribute says which is in use: `full` or `plain`.

Weapon source cues follow actual discharges at the firing mount: cyan laser glow,
violet or blue particle discharge, white kinetic flash, pale yellow point defence,
and green missile launch flare. A cue does not mean the attack hit or damaged anything.
Enemy sources are shown only at mounts currently resolved by the observing sensors.
Effects use the ship's body frame and follow its orientation.

New exterior damage flashes orange for about 0.6 real seconds, at any time compression.
A rust-coloured outline remains around damaged sections or mounts after the flash fades; destroyed
parts disappear. This display follows armour, structure and exposed mount integrity,
and never reveals machinery behind armour. A newly resolved, previously damaged part
shows its existing outline without inventing a fresh hit. Beam landing glows show
energy arriving, independently of whether that energy damages anything.

Each slug or missile that strikes a ship throws a spray of molten sparks out of the struck
point, more for a more energetic impact. With nothing in vacuum to slow or bend them they fly
in straight lines, cooling from white-hot through orange to dull red, and are gone within about
1.5 real seconds. A strike on the own ship, or a nuclear burst near it, also jolts the own-ship
camera for under a second; the camera then returns exactly where the player left it. There is
no jolt when the system asks for reduced motion. The simulation shows an impact only for the
0.1 s step it landed in, so at high time compression some impacts throw no sparks.

## Manual verification

With Node.js/npm and Firefox installed, run this command in PowerShell 7 from
`C:/docs/git/spaceBattle`:

```powershell
npm.cmd ci; if ($LASTEXITCODE -eq 0) { npm.cmd run dev }
```

Start free battles with player-controlled ships using laser, charged/neutral particle,
kinetic, missile and point defence weapons. Select Fire freely or launch a missile and
watch the instrument view. Expect a local source cue only when the weapon actually
fires, clearing during reloading or when fire is held. Turn and burn while firing;
the cue should stay at its mount. Observe contacts at different ranges: unresolved
mounts must not disclose firing locations. Repeat with Test mode to inspect both ships.

Let the enemy fire on your ship, then hold fire on both sides. Expect orange feedback
at the damaged section or mount, followed by a lasting outline. Subsequent hits update
the outline and flash again, for about the same real time at 1× and at 100×. Damage to hidden
internal components is not painted on the exterior. A completely deflected attack
must not produce an orange damage flash or outline.

Fight an enemy with kinetic guns or missiles, such as Sling. When a slug or missile strikes
your ship, expect sparks to fly from the struck point and the own-ship view to shudder briefly,
then settle where it was. Strikes on the enemy throw sparks in the telescope view, without a
shudder. Turn on your system's reduced-motion setting (Windows: Settings › Accessibility ›
Visual effects › Animation effects off) and reload: strikes still throw sparks, with no shudder.
