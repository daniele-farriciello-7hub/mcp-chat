/**
 * The lists of documents without AI as the browser keeps them: `settings.noAiDocumentLists`, an array edited in
 * Configurazione → Documenti → Documenti senza AI and read by the chat (`matchDocumentList.js`, `selectDocuments.js`).
 * Like the commands without AI (../commands/commandSettings.js) it is a fixed answer to an exact message, but the
 * answer is a card of files the browser picks from the documents catalog: no model call, no tokens, no server.
 *
 * A list:
 *   id            stable, generated (`newDocumentListId`, always 'list-…'); shortcuts point to it exactly as they point to
 *                 a command (the ids of the two never collide: commands are 'cmd-…', the old one 'erogato')
 *   name          what the panel, the shortcut picker and the Storico show, and the heading of the card in the chat
 *   enabled       off until the admin switches it on
 *   triggers      exact messages that show it: the same words-matching rules as a command (`normalizeTrigger`), and no
 *                 word may belong to two lists or to a list and a command (`claimTriggers`, the panels enforce it)
 *   intro         an optional line the assistant writes under the card ('' = a plain "Ecco i file")
 *   emptyMessage  what the chat says when nothing matches ('' = the default one, `defaultEmptyMessage`)
 *   selection     'drive', 'fixed' or 'rule' ("Cartella Drive", "Scelti a mano", "Per categoria" in the panel):
 *     rule    categories (0..n names of settings.documentCategories: a document qualifies with any of them; none = every
 *             document), nameContains (text the file name must contain, '' = any), sort ('recent' by the document's
 *             date, documents/documentDate.js, or 'name'), limit (1 to 50, 6 by default)
 *     fixed   documentIds, the files the admin chose by hand, in the order shown; a file that is gone is skipped
 *     drive   a Google Drive folder kept in step by the server (features/drive): driveSourceId (the id of a connected
 *             Drive source, '' = none chosen yet), drivePath ('' = the whole source, else the path of a subfolder
 *             inside it: folder names joined by '/', as the documents carry it in their own `drivePath`),
 *             includeSubfolders (the folders below that path count too, true by default), plus sort and limit as in a
 *             rule. driveSourceName is only the folder's name as it was when the admin chose it: what the panel shows
 *             while the sources load or after the source was removed (the live name wins when there is one)
 *
 * Any document qualifies, studied or archive-only. Pure and dependency-free, so it loads in plain node.
 */
import {
  MAX_LISTING_FILES,
  DEFAULT_LISTING_FILES,
  clampListingLimit
} from '@/features/documents/listingLimits';

export const LIST_SELECTION = { rule: 'rule', fixed: 'fixed', drive: 'drive' };
export const LIST_SORT = { recent: 'recent', name: 'name' };

/** Most files an admin can pick by hand for one list: the cap of every listing. */
export const MAX_FIXED_DOCUMENTS = MAX_LISTING_FILES;
export const MAX_LIST_NAME_CHARS = 80;
export const MAX_NAME_FILTER_CHARS = 100;
export const MAX_DRIVE_NAME_CHARS = 200;

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
// a Drive id (the id of a Drive source is the id of its folder): letters, digits, '-' and '_'
const DRIVE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const text = value => (typeof value === 'string' ? value : '');

/** What the chat says when a list matches nothing and the admin wrote no message of their own. */
export const defaultEmptyMessage = list =>
  `Non ho trovato documenti da mostrare per «${list?.name?.trim() || 'questo elenco'}» in questo momento.`;

/**
 * The heading of a list's card: its name. (Lists saved before the separate title was dropped may still carry a `title`;
 * `normalizeDocumentList` leaves it out, so it is never read.)
 */
export const listTitle = list => text(list?.name).trim() || 'File disponibili';

/**
 * A path inside a Drive source as the documents carry it (`drivePath`: folder names joined by '/', '' = the source's
 * own folder) with no empty segments: leading, trailing and doubled slashes are dropped. Names are kept as they are
 * (capitals and blanks matter: they are what Drive calls the folder).
 */
export const cleanDrivePath = value =>
  text(value)
    .split('/')
    .filter(segment => segment.trim())
    .join('/');

/** The names of the folders of a Drive path, outermost first ([] = the source's own folder). */
export const drivePathSegments = value => cleanDrivePath(value).split('/').filter(Boolean);

/**
 * The one-line summary of a list for its row in the panel. A rule says what it picks (its categories, a word in the
 * name, both, or "tutti i documenti" when it has neither), then the order and the limit; a hand-made list says how
 * many documents were chosen; a Drive list names the folder (and the subfolder, when one is set).
 *
 * `driveSources` (optional, `[{ id, name }]`, the connected Drive folders once they are known) gives a Drive list the
 * folder's current name and marks one that is not connected any more; without it the name saved with the list is used.
 */
export function documentListSummary(list, driveSources = null) {
  const order = list?.sort === LIST_SORT.name ? 'per nome' : 'più recenti';
  if (list?.selection === LIST_SELECTION.fixed) {
    const count = Array.isArray(list.documentIds) ? list.documentIds.length : 0;
    return `Scelti a mano · ${count === 0 ? 'nessun documento' : count === 1 ? '1 documento' : `${count} documenti`}`;
  }
  if (list?.selection === LIST_SELECTION.drive) {
    if (!text(list.driveSourceId)) return 'Cartella Drive · nessuna cartella scelta';
    const source = Array.isArray(driveSources)
      ? driveSources.find(item => item.id === list.driveSourceId)
      : null;
    const name = text(source?.name).trim() || text(list.driveSourceName).trim() || 'cartella senza nome';
    const folder = [name, ...drivePathSegments(list.drivePath)].join(' / ');
    const notes = [
      Array.isArray(driveSources) && !source ? 'non più collegata' : '',
      list.includeSubfolders === false ? 'senza sottocartelle' : ''
    ].filter(Boolean);
    return `Cartella Drive «${folder}»${notes.length ? ` (${notes.join(', ')})` : ''} · ${order}, fino a ${list.limit}`;
  }
  const categories = Array.isArray(list?.categories) ? list.categories : [];
  const word = text(list?.nameContains).trim();
  const filters = [];
  if (categories.length) filters.push(categories.join(', '));
  if (word) filters.push(`nome contiene "${word}"`);
  const what = filters.length ? filters.join(' · ') : 'tutti i documenti';
  return `${what} · ${order}, fino a ${list?.limit}`;
}

/** A list of strings without empty entries or repeats (capitals and accents aside, so «Mutuo» and «mutuo» are one). */
function uniqueStrings(value, key = item => item.toLowerCase()) {
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(key(clean))) continue;
    seen.add(key(clean));
    list.push(clean);
  }
  return list;
}

/** One list as the browser uses it, or null when it is not one (no safe id). Missing values get the defaults. */
export function normalizeDocumentList(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id).trim();
  if (!SAFE_ID.test(id)) return null;
  return {
    id,
    name: text(raw.name).trim().slice(0, MAX_LIST_NAME_CHARS) || id,
    enabled: raw.enabled === true,
    // an empty list is the admin's choice (no word shows it, only a shortcut)
    triggers: Array.isArray(raw.triggers) ? raw.triggers.filter(t => typeof t === 'string') : [],
    intro: text(raw.intro),
    emptyMessage: text(raw.emptyMessage),
    selection:
      raw.selection === LIST_SELECTION.fixed || raw.selection === LIST_SELECTION.drive
        ? raw.selection
        : LIST_SELECTION.rule,
    categories: uniqueStrings(raw.categories),
    nameContains: text(raw.nameContains).trim().slice(0, MAX_NAME_FILTER_CHARS),
    sort: raw.sort === LIST_SORT.name ? LIST_SORT.name : LIST_SORT.recent,
    limit: clampListingLimit(raw.limit, DEFAULT_LISTING_FILES),
    documentIds: uniqueStrings(raw.documentIds, item => item)
      .filter(id => id.length <= 200)
      .slice(0, MAX_FIXED_DOCUMENTS),
    driveSourceId: DRIVE_ID.test(text(raw.driveSourceId).trim()) ? text(raw.driveSourceId).trim() : '',
    driveSourceName: text(raw.driveSourceName).trim().slice(0, MAX_DRIVE_NAME_CHARS),
    drivePath: cleanDrivePath(raw.drivePath),
    includeSubfolders: raw.includeSubfolders !== false
  };
}

/** The lists of a stored settings object: the array when there is one, else none. The first of two with one id wins. */
export function normalizeDocumentLists(stored) {
  const lists = Array.isArray(stored?.noAiDocumentLists)
    ? stored.noAiDocumentLists.map(normalizeDocumentList)
    : [];
  const seen = new Set();
  return lists.filter(list => {
    if (!list || seen.has(list.id)) return false;
    seen.add(list.id);
    return true;
  });
}

/**
 * A new id, different from the ones in `existing` (lists, or lists and commands: anything with an `id`): 'list-' and
 * eight letters or digits.
 */
export function newDocumentListId(existing = []) {
  const taken = new Set(existing.map(item => item.id));
  let id;
  do id = `list-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;
  while (taken.has(id));
  return id;
}

/**
 * A new list: off, with no words, a Google Drive folder as the source (none chosen yet: the panel asks for one before it
 * can be switched on). Sort and limit are already set to the defaults (recent, six), as the Drive folder and the rule
 * use them. The admin sets it up and switches it on. `existing` is every list and command already there (ids must not
 * repeat). `driveConnected` (default true) says whether a Drive folder is connected: the caller knows (the section reads
 * the sources), this stays pure, and with none a new list starts as hand-picked files ('fixed', none yet) instead, as a
 * Drive list could not be set up. Only this factory prefers 'drive' or 'fixed': a stored list with no `selection` still
 * reads as a rule (`normalizeDocumentList`).
 */
export const createDocumentList = (existing, { driveConnected = true } = {}) =>
  normalizeDocumentList({
    id: newDocumentListId(existing),
    name: 'Nuovo elenco',
    enabled: false,
    selection: driveConnected ? LIST_SELECTION.drive : LIST_SELECTION.fixed,
    sort: LIST_SORT.recent,
    limit: DEFAULT_LISTING_FILES
  });
