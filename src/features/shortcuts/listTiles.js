/**
 * The welcome-screen tiles ("Cosa posso fare", `settings.shortcuts`) that show a list of documents without AI, seen
 * from the list: which tiles point to it, the tile that would, and what is left when it goes. A tile points to a list
 * through its `command` field, which holds the list's id (noAiTargets.js). Tiles have no id of their own: they are told
 * apart by their place in the array (`index`), valid for the array they were read from. Pure and dependency-light, so it
 * loads in plain node (functions/scripts/document-lists.test.mjs).
 *
 * There is no cap on the admin's tiles (only the operators' personal ones have a limit, enforced by the server), so
 * adding one never fails; the lengths below are the ones the server keeps for a personal shortcut
 * (functions/src/shortcuts/personalShortcuts.js), so a tile made here would pass the same check.
 */
import { commandText } from '@/features/chat/commands/matchCommand';

export const TILE_LIMITS = { title: 60, description: 120, prompt: 1000 };

/** The line under the title of a tile made for a list: the admin rewrites it in Scorciatoie → Riquadri if they like. */
export const DEFAULT_TILE_DESCRIPTION = 'I file, subito.';

/** The title of a tile made for a list: its name (a list with none yet: "Elenco di documenti"), cut to fit. */
const tileTitle = list => (list?.name || '').trim().slice(0, TILE_LIMITS.title) || 'Elenco di documenti';

/** The tiles that show this list, each with its place in `shortcuts`: `[{ index, shortcut }]`. */
export const tilesPointingTo = (list, shortcuts) =>
  (Array.isArray(shortcuts) ? shortcuts : [])
    .map((shortcut, index) => ({ index, shortcut }))
    .filter(({ shortcut }) => Boolean(list?.id) && shortcut?.command === list.id);

/**
 * The tile for a list, for everyone, at the end of the tiles: the list's name as the title, a short line under it, and
 * the list's id as its `command`. Its question is the list's first word (or its name): what the chat writes when the
 * tile is tapped and what the model gets if the list is switched off or deleted later, as for any shortcut that
 * runs something without AI (personalShortcuts.js). Returns null when a tile already shows the list (one is enough:
 * the editor links to it instead).
 */
export function newTileForList(list, shortcuts) {
  if (!list?.id || tilesPointingTo(list, shortcuts).length > 0) return null;
  const title = tileTitle(list);
  return {
    icon: 'documents',
    title,
    description: DEFAULT_TILE_DESCRIPTION,
    prompt: (commandText(list).trim() || title).slice(0, TILE_LIMITS.prompt),
    command: list.id
  };
}

/** `shortcuts` without the tiles that show this list (when the admin deletes the list and wants its tile gone too). */
export const withoutTilesPointingTo = (list, shortcuts) => {
  const gone = new Set(tilesPointingTo(list, shortcuts).map(({ index }) => index));
  return (Array.isArray(shortcuts) ? shortcuts : []).filter((_, index) => !gone.has(index));
};
