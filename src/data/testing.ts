import { parseDesign, type Design } from '../sim/design';
import bastion from './archetypes/bastion.json';
import bulwark from './archetypes/bulwark.json';
import lance from './archetypes/lance.json';
import needle from './archetypes/needle.json';
import pyre from './archetypes/pyre.json';
import quiver from './archetypes/quiver.json';
import rampart from './archetypes/rampart.json';
import rime from './archetypes/rime.json';
import sling from './archetypes/sling.json';
import torch from './archetypes/torch.json';
import ward from './archetypes/ward.json';

/** Test helpers for the game's data. Not used by the game itself. */

/**
 * Ships that each fight one way only, for tests of how a captain handles a pure gunboat, a lone
 * laser or a missile boat. They are the hand-made designs as they were before those took on the
 * standard armament of their hull size (see `armamentDepartures`), under the same ids: `lance` a
 * frigate with one laser, `sling` two kinetic guns, `quiver` and `pyre` two launchers, `torch` a
 * charged particle beam, `needle` a neutral one, `ward` and `rime` a laser behind a magnetic or a
 * coolant shield, `rampart` a laser and point defence, `bulwark` launchers with anti-missile
 * missiles, and `bastion` a cruiser with two long-range lasers. The shipyard still builds ships
 * like these, so the captain must still fight them well.
 */
export const ARCHETYPE_DESIGNS: readonly Design[] = [
  lance,
  bastion,
  sling,
  quiver,
  pyre,
  torch,
  needle,
  rampart,
  ward,
  rime,
  bulwark,
].map(parseDesign);

/** An archetype design by id. */
export const archetypeDesign = (id: string): Design => {
  const design = ARCHETYPE_DESIGNS.find((d) => d.id === id);
  if (!design) throw new Error(`No archetype design "${id}"`);
  return design;
};
