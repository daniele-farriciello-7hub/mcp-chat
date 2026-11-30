/**
 * Google Drive folders as a list of documents without AI sees them (documentListSettings.js, selection 'drive').
 * A Drive source is a folder the server keeps in step with the archive (features/drive, functions/src/drive); every
 * document it brings in carries `driveSourceIds` (the sources it belongs to) and `drivePath`, the folder it sits in
 * relative to the source's own folder: '' for a file directly in it, else the names of the subfolders joined by '/'
 * ("Direzione" or "Direzione/2026", `joinPath` in functions/src/drive/listing.js). The chat's catalog entries and the
 * panel's (`catalogEntryOf`) carry both fields, so the same functions here pick the files for the chat's card, draw
 * the editor's choices and show its preview. Pure and dependency-free (apart from the settings' path helpers), so
 * they load in plain node.
 */
import { cleanDrivePath, drivePathSegments } from './documentListSettings.js';

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

const sourcesOf = entry => (Array.isArray(entry?.driveSourceIds) ? entry.driveSourceIds : []);
const pathOf = entry => cleanDrivePath(entry?.drivePath);

/**
 * Whether a catalog entry belongs to the Drive folder a list asks for: it comes from the list's source and sits in
 * `drivePath` ('' = the source's own folder) or, with `includeSubfolders` (anything but `false`), anywhere below it.
 * A path matches whole folder names only: «Direzione» is not «Direzione 2025».
 */
export function isInDriveFolder(entry, { driveSourceId, drivePath, includeSubfolders } = {}) {
  if (!driveSourceId || !sourcesOf(entry).includes(driveSourceId)) return false;
  const wanted = cleanDrivePath(drivePath);
  const own = pathOf(entry);
  if (own === wanted) return true;
  if (includeSubfolders === false) return false;
  return !wanted || own.startsWith(`${wanted}/`);
}

/** Folder paths ordered like a file manager: «Direzione» before «Direzione/2026», «2» before «10». */
function comparePaths(a, b) {
  const left = a.split('/');
  const right = b.split('/');
  for (let depth = 0; depth < Math.min(left.length, right.length); depth++) {
    const order = collator.compare(left[depth], right[depth]);
    if (order) return order;
  }
  return left.length - right.length;
}

/**
 * The subfolders of one source that appear in its documents' paths, as paths ('Direzione', 'Direzione/2026'), in
 * folder order. A folder with no document of its own but with subfolders that have some is there too (the admin may
 * want everything below it); a folder with no document at all, nor below it, has nothing to come from and is not.
 */
export function driveSubfolders(entries, sourceId) {
  const paths = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!sourceId || !sourcesOf(entry).includes(sourceId)) continue;
    const segments = drivePathSegments(entry.drivePath);
    for (let depth = 1; depth <= segments.length; depth++) paths.add(segments.slice(0, depth).join('/'));
  }
  return [...paths].sort(comparePaths);
}

/** Whether any of `subfolders` (`driveSubfolders`) lies below `path` ('' = the source's own folder). */
export const hasSubfoldersBelow = (subfolders, path) => {
  const wanted = cleanDrivePath(path);
  return subfolders.some(folder => (wanted ? folder.startsWith(`${wanted}/`) : true));
};

/** A path for people: the folder names with " / " between them ('Direzione/2026' → 'Direzione / 2026'). */
export const drivePathLabel = path => drivePathSegments(path).join(' / ');

/**
 * The Drive folder a hand-made list already draws from, when it does: every chosen document that is still in the
 * catalog comes from one source and sits in one path. `{ driveSourceId, drivePath }`, or null (no document, one that
 * is not from Drive, or files from different folders). The editor preselects it when the admin switches the list to
 * "Cartella Drive". A document that is in several sources counts for the first one they all share.
 */
export function driveFolderOfDocuments(entries, documentIds) {
  const byId = new Map((Array.isArray(entries) ? entries : []).map(entry => [entry.id, entry]));
  const chosen = (Array.isArray(documentIds) ? documentIds : []).map(id => byId.get(id)).filter(Boolean);
  if (!chosen.length) return null;
  const path = pathOf(chosen[0]);
  if (chosen.some(entry => pathOf(entry) !== path)) return null;
  const shared = sourcesOf(chosen[0]).filter(id => chosen.every(entry => sourcesOf(entry).includes(id)));
  return shared.length ? { driveSourceId: shared[0], drivePath: path } : null;
}
