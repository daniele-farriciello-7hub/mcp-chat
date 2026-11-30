/**
 * The welcome-screen tiles ("Cosa posso fare", `settings.shortcuts`) that show a list of documents without AI, seen
 * from the list: which tiles point to it, the one the admin picks for it (or a new one), what is left when it is
 * unlinked, and what is left when the list goes. A tile points to a list through its `command` field, which holds the
 * list's id (noAiTargets.js); its `prompt` stays stored whatever `command` is, so unlinking gives the question back.
 * Tiles have no id of their own: they are told apart by their place in the array (`index`, as in Scorciatoie →
 * Riquadri), valid for the array they were read from; none of the helpers adds, removes or reorders tiles except to
 * append the new one, so an index stays valid across them. Pure and dependency-light, so it loads in plain node
 * (functions/scripts/document-lists.test.mjs).
 *
 * There is no cap on the admin's tiles (only the operators' personal ones have a limit, enforced by the server), so
 * adding one never fails; the lengths below are the ones the server keeps for a personal shortcut
 * (functions/src/shortcuts/personalShortcuts.js), so a tile made here would pass the same check.
 */
import { commandText } from '@/features/chat/commands/matchCommand';
import { TARGET_KIND } from './noAiTargets';

export const TILE_LIMITS = { title: 60, description: 120, prompt: 1000 };

/** The line under the title of a tile made for a list: the admin rewrites it in Scorciatoie → Riquadri if they like. */
export const DEFAULT_TILE_DESCRIPTION = 'I file, subito.';

/** The title of a tile made for a list: its name (a list with none yet: "Elenco di documenti"), cut to fit. */
const tileTitle = list => (list?.name || '').trim().slice(0, TILE_LIMITS.title) || 'Elenco di documenti';

/** The question a tile for a list asks the model when it does not run it: the list's first word, or its name. */
const questionFor = list => (commandText(list).trim() || tileTitle(list)).slice(0, TILE_LIMITS.prompt);

const isTile = value => value !== null && typeof value === 'object';
const pointsTo = (tile, list) => Boolean(list?.id) && tile?.command === list.id;
const tilesOf = shortcuts => (Array.isArray(shortcuts) ? shortcuts : []);

/** The tiles that show this list, each with its place in `shortcuts`: `[{ index, shortcut }]`. */
export const tilesPointingTo = (list, shortcuts) =>
  tilesOf(shortcuts)
    .map((shortcut, index) => ({ index, shortcut }))
    .filter(({ shortcut }) => pointsTo(shortcut, list));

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
    prompt: questionFor(list),
    command: list.id
  };
}

/** `shortcuts` without the tiles that show this list (when the admin deletes the list and wants its tile gone too). */
export const withoutTilesPointingTo = (list, shortcuts) => {
  const gone = new Set(tilesPointingTo(list, shortcuts).map(({ index }) => index));
  return tilesOf(shortcuts).filter((_, index) => !gone.has(index));
};

/**
 * A tile that stops showing the list: no `command`, so tapping it sends its question to the model again. The question
 * is the one it had; a tile that never had one (or only kept the id in its place, as an old shortcut did) gets the
 * list's first word or name, so it is not empty.
 */
const unlinked = (tile, list) => {
  const prompt = typeof tile.prompt === 'string' ? tile.prompt : '';
  return {
    ...tile,
    command: '',
    prompt: !prompt.trim() || prompt === list.id ? questionFor(list) : tile.prompt
  };
};

/**
 * Every tile that shows this list goes back to asking the model its question (`unlinked`); the others are the same
 * objects. The tiles keep their places.
 */
export const unlinkTilesFromList = (list, shortcuts) =>
  tilesOf(shortcuts).map(tile => (pointsTo(tile, list) ? unlinked(tile, list) : tile));

/**
 * The tile at `index` shows this list: its `command` becomes the list's id (the question it had stays stored; a command
 * or another list it ran is replaced). The tile is "the" tile of the list: any other tile that showed it goes back to
 * its question, as the editor's select holds one choice. No such tile, or no list: `shortcuts` as it was.
 */
export function linkTileToList(list, shortcuts, index) {
  const tiles = tilesOf(shortcuts);
  if (!list?.id || !isTile(tiles[index])) return tiles;
  return tiles.map((tile, i) => {
    if (i === index) return { ...tile, command: list.id };
    return pointsTo(tile, list) ? unlinked(tile, list) : tile;
  });
}

/** A new tile for the list (`newTileForList`) at the end of the tiles; any tile that showed it goes back to its question. */
export function linkNewTileToList(list, shortcuts) {
  const tiles = unlinkTilesFromList(list, shortcuts);
  const tile = newTileForList(list, tiles);
  return tile ? [...tiles, tile] : tiles;
}

/**
 * What a tile does now, seen from a list: `here` (shows this list), `question` (asks the model), `command` or
 * `documents` (shows another command or list, named), `gone` (its command or list was deleted), `unknown` (it runs
 * something without AI and `targets` is not known).
 */
const NOW = {
  here: 'here',
  question: 'question',
  command: 'command',
  documents: 'documents',
  gone: 'gone',
  unknown: 'unknown'
};

const nowOf = (tile, list, targets) => {
  if (pointsTo(tile, list)) return { now: NOW.here };
  if (!tile.command) return { now: NOW.question };
  if (!Array.isArray(targets)) return { now: NOW.unknown };
  const target = targets.find(item => item?.id === tile.command);
  if (!target) return { now: NOW.gone };
  const name = (typeof target.name === 'string' && target.name.trim()) || 'senza nome';
  return { now: target.kind === TARGET_KIND.documents ? NOW.documents : NOW.command, name };
};

const NOW_LABEL = {
  [NOW.question]: () => 'domanda al modello',
  [NOW.command]: name => `comando ${name}`,
  [NOW.documents]: name => `elenco ${name}`,
  [NOW.gone]: () => 'comando o elenco eliminato',
  [NOW.unknown]: () => 'senza AI'
};

/**
 * The choices of the list's tile select: every tile, in order, as `{ index, title, label, now, name? }`. `label` is the
 * title in quotes, and what the tile does now unless it already shows this list («Erogato» (ora: comando Erogato)):
 * choosing a tile that runs something else replaces it. `targets` are the commands and the lists as one list
 * (noAiTargets.js).
 */
export const tileOptions = (list, shortcuts, targets) =>
  tilesOf(shortcuts).flatMap((tile, index) => {
    if (!isTile(tile)) return [];
    const title = (typeof tile.title === 'string' && tile.title.trim()) || 'senza titolo';
    const { now, name } = nowOf(tile, list, targets);
    const suffix = NOW_LABEL[now] ? ` (ora: ${NOW_LABEL[now](name)})` : '';
    return [{ index, title, label: `«${title}»${suffix}`, now, ...(name ? { name } : {}) }];
  });

/**
 * One line for the admin when choosing a tile (`tileOptions`) takes it away from what it ran: "" when it asked the
 * model or already showed this list (nothing is lost: its question stays stored).
 */
export function replacedNote(option) {
  const tile = `Il riquadro «${option?.title}»`;
  switch (option?.now) {
    case NOW.command:
      return `${tile} non esegue più il comando «${option.name}»: ora mostra questo elenco.`;
    case NOW.documents:
      return `${tile} non mostra più l’elenco «${option.name}»: ora mostra questo.`;
    case NOW.gone:
      return `${tile} puntava a un comando o elenco eliminato: ora mostra questo elenco.`;
    default:
      return '';
  }
}
