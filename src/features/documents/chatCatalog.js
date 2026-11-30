/**
 * The archive as the chat assistant sees it: a compact list of indexed documents (id, name, type,
 * the admin's description of an image, index card, mode, categories) and the file of a single document
 * when the model asks to read it.
 *
 * The list holds EVERY indexed document, whatever its mode: the chat splits it (archiveMode.js
 * `splitByMode`). Studied documents go in the system prompt of every turn (chat/systemPrompt.js); archive
 * ones never do. `search_archive` searches this same whole list, any mode (a listing such as "the latest 20
 * communications" must not depend on how the documents are used), and `share_file` / `offer_files` accept the
 * ids of both. `categories` here are only those still in the admins' list. `date` is the document's date in
 * milliseconds (documentDate.js), for the listings that go "from the most recent": `search_archive` and the
 * lists without AI sort by it, and it is never written into the system prompt. `driveSourceIds` and `drivePath` (a
 * Drive document's sources and folder, schema.js) are for the lists without AI that show a Drive folder: no token
 * cost either.
 */
'use client';

import { getDoc, getDocs } from 'firebase/firestore';
import { ref } from 'firebase/storage';
import { storage } from '@/shared/firebase/app';
import { getSettings } from '@/features/settings/settingsStore';
import { INDEXING_STATUS, documentRef, documentsCollection } from './schema';
import { geminiMimeTypeOf } from './fileTypes';
import { isArchive, modeOf } from './archiveMode';
import { visibleCategories } from './categories';
import { documentDateMs } from './documentDate';

const CACHE_TTL_MS = 60_000;

let cache = null; // { loadedAt, entries }

/** Called whenever an index card or a description is added, changed or removed, so the chat sees it immediately. */
export function invalidateChatCatalog() {
  cache = null;
}

export const gcsUri = storagePath => {
  const fileRef = ref(storage, storagePath);
  return `gs://${fileRef.bucket}/${fileRef.fullPath}`;
};

export async function getChatCatalog() {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache.entries;
  const [snapshot, { documentCategories }] = await Promise.all([
    getDocs(documentsCollection()),
    getSettings()
  ]);
  const entries = snapshot.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(d => d.indexingStatus === INDEXING_STATUS.done && d.indexCard)
    .map(d => ({
      id: d.id,
      name: d.name,
      mimeType: d.mimeType,
      description: d.description || '',
      ...d.indexCard,
      mode: modeOf(d),
      categories: visibleCategories(d.categories, documentCategories),
      // epoch ms or null: what "the most recent N" listings sort by (documentDate.js). Not in the system prompt
      date: documentDateMs(d),
      // a Drive document: the sources it belongs to and the folder it sits in, for the lists without AI that show a
      // Drive folder (chat/documentLists/driveFolders.js). Not in the system prompt either
      driveSourceIds: Array.isArray(d.driveSourceIds) ? d.driveSourceIds : [],
      drivePath: typeof d.drivePath === 'string' ? d.drivePath : ''
    }));
  cache = { loadedAt: Date.now(), entries };
  return entries;
}

/**
 * A document ready to hand to Gemini as fileData, or null if missing, not indexed or without bytes.
 * `fileUri` is null for a file Gemini cannot look at (a GIF): the model has only the card for it.
 * An archive document is never handed over: `{ id, name, archiveOnly: true }`, whatever the cached catalog
 * said, since this is read from the document itself.
 */
export async function getDocumentForReading(id) {
  const snapshot = await getDoc(documentRef(id));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  if (isArchive(data)) return { id, name: data.name, archiveOnly: true };
  if (data.indexingStatus !== INDEXING_STATUS.done || !data.storagePath) return null;
  return {
    id,
    name: data.name,
    mimeType: geminiMimeTypeOf(data),
    fileUri: geminiMimeTypeOf(data) ? gcsUri(data.storagePath) : null
  };
}
