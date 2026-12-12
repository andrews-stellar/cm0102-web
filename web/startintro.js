// The start box's first sentence: how much of the game files comes, or that they are here already. A few small files missing
// (an update's) are named in KB: "0.0 MB of game files download" read wrongly (the owner's screenshot, 12 December 2026).
// t(key, vars): the page's translation; mb(bytes): its size text.
const SMALL = 52429;                       // under 0.05 MB, mb() shows "0.0 MB"
export function introSize({ toGet, have, t, mb }) {
  if (toGet <= 0) return t('The game files are in this browser already.');
  if (toGet < SMALL) return t('The game files are in this browser already, apart from a few small ones ({size}).', { size: `${Math.max(1, Math.round(toGet / 1024))} KB` });
  return have ? t('{size} of game files download into this browser once ({here} are here already).', { size: mb(toGet), here: mb(have) })
    : t('{size} of game files download into this browser once.', { size: mb(toGet) });
}
