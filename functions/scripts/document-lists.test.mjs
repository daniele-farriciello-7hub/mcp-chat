/**
 * Tests the lists of documents without AI (src/features/chat/documentLists/): how a list is kept in the settings,
 * which message shows it (the same words rules as the commands, and no word shared with a command or another list), which
 * documents it picks (a rule over the catalog, a hand-made list or a Google Drive folder, studied and archive-only
 * documents alike), the reply the chat builds from it with no model call, and the pieces around it: the date of a document, the limits of a
 * listing, the shortcuts that point to a list. The browser code is loaded as it is (support/src-alias.mjs);
 * Firebase, which a few modules reach for, is mocked. Run: npm test.
 */
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { registerSrcAlias } from './support/src-alias.mjs';

registerSrcAlias();
const src = file => new URL(`../../src/${file}`, import.meta.url).href;

// ── Firebase, replaced ───────────────────────────────────────────────────────

const world = { catalog: [], catalogError: null, calls: 0 };
const reset = () => Object.assign(world, { catalog: [], catalogError: null, calls: 0 });

mock.module(src('features/documents/chatCatalog.js'), {
  namedExports: {
    getChatCatalog: async () => {
      world.calls++;
      if (world.catalogError) throw world.catalogError;
      return world.catalog;
    }
  }
});
mock.module(src('shared/firebase/functions.js'), { namedExports: { callFunction: async () => ({}) } });
mock.module(src('features/settings/settingsStore.js'), {
  namedExports: { getSettings: async () => ({}), saveSettingsFields: async () => ({}) }
});

const { documentDateMs, documentDay, formatDocumentDay, byRecent, byName, nameDateMs } = await import(
  src('features/documents/documentDate.js')
);
const { DEFAULT_LISTING_FILES, MAX_LISTING_FILES, clampListingLimit, listingDefaultFilesOf } = await import(
  src('features/documents/listingLimits.js')
);
const {
  LIST_SELECTION,
  LIST_SORT,
  MAX_FIXED_DOCUMENTS,
  cleanDrivePath,
  createDocumentList,
  defaultEmptyMessage,
  documentListSummary,
  listTitle,
  newDocumentListId,
  normalizeDocumentList,
  normalizeDocumentLists
} = await import(src('features/chat/documentLists/documentListSettings.js'));
const {
  DOCUMENT_LIST_MODEL,
  documentListFor,
  documentListReplyLabel,
  documentListText,
  isDocumentListOn,
  isDocumentListRunnable
} = await import(src('features/chat/documentLists/matchDocumentList.js'));
const { catalogEntryOf, selectDocuments } = await import(
  src('features/chat/documentLists/selectDocuments.js')
);
const { driveFolderOfDocuments, drivePathLabel, driveSubfolders, hasSubfoldersBelow, isInDriveFolder } =
  await import(src('features/chat/documentLists/driveFolders.js'));
const { DOCUMENT_LIST_ERROR_MESSAGE, streamDocumentListReply } = await import(
  src('features/chat/documentLists/streamDocumentListReply.js')
);
const { claimTriggers, normalizeCommand } = await import(src('features/chat/commands/commandSettings.js'));
const { COMMAND_MODEL, commandFor, commandReplyLabel, triggerCollisions } = await import(
  src('features/chat/commands/matchCommand.js')
);
const { TARGET_KIND, isTargetOn, noAiTargets, targetLabel } = await import(
  src('features/shortcuts/noAiTargets.js')
);
const { shortcutSummary, shortcutText } = await import(src('features/shortcuts/personalShortcuts.js'));
const {
  DEFAULT_TILE_DESCRIPTION,
  TILE_LIMITS,
  linkNewTileToList,
  linkTileToList,
  newTileForList,
  replacedNote,
  tileOptions,
  tilesPointingTo,
  unlinkTilesFromList,
  withoutTilesPointingTo
} = await import(src('features/shortcuts/listTiles.js'));

beforeEach(reset);

const CATEGORIES = ['Comunicazioni', 'Direzione', 'Mutuo', 'Modulistica'];
const day = (y, m, d) => Date.UTC(y, m - 1, d, 12);

const entry = (id, name, extra = {}) => ({
  id,
  name,
  mode: 'studied',
  categories: [],
  date: null,
  ...extra
});

/** A list as the settings hold it, with what the test cares about. */
const list = (extra = {}) =>
  normalizeDocumentList({ id: 'list-comunic', name: 'Comunicazioni', enabled: true, ...extra });

// ── the date of a document ───────────────────────────────────────────────────

test('a Drive document is dated by the last change on Drive, an upload by when it was uploaded', () => {
  const drive = {
    driveModifiedTime: '2026-11-25T08:30:00.000Z',
    createdAt: { toMillis: () => day(2026, 12, 1) }
  };
  assert.equal(documentDateMs(drive), Date.parse('2026-11-25T08:30:00.000Z'));
  // a Firestore Timestamp, as it comes from the SDK
  assert.equal(documentDateMs({ createdAt: { toMillis: () => day(2026, 11, 3) } }), day(2026, 11, 3));
  // `{seconds, nanoseconds}`, as it comes from a JSON copy
  assert.equal(
    documentDateMs({ createdAt: { seconds: 1_700_000_000, nanoseconds: 500_000_000 } }),
    1_700_000_000_500
  );
  // a write not yet confirmed has no createdAt: the index time stands in, then nothing
  assert.equal(documentDateMs({ createdAt: null, indexedAt: { toMillis: () => 42 } }), 42);
  assert.equal(documentDateMs({}), null);
  assert.equal(documentDateMs(null), null);
  // a date that is not one is ignored, not turned into NaN
  assert.equal(documentDateMs({ driveModifiedTime: 'mai', createdAt: { toMillis: () => 7 } }), 7);
});

test('a date written in the name wins over the dates the document carries', () => {
  const uploaded = {
    createdAt: { toMillis: () => day(2026, 11, 27) },
    driveModifiedTime: '2026-11-27T09:00:00.000Z'
  };
  // ISO, with the separators a file name may use
  for (const name of [
    'Comunicazione - 2026-11-25 - Orari.pdf',
    'Comunicazione_2026_11_25_Orari.pdf',
    'Comunicazione 2026.11.25.pdf'
  ]) {
    assert.equal(documentDateMs({ name, ...uploaded }), day(2026, 11, 25), name);
  }
  // Italian, day first
  for (const name of [
    'Comunicazione 25-11-2026.pdf',
    'Comunicazione 25/11/2026.pdf',
    'Comunicazione 25.11.2026.pdf'
  ]) {
    assert.equal(documentDateMs({ name, ...uploaded }), day(2026, 11, 25), name);
  }
  // it is a calendar day: what is displayed is the day the name says, in winter and in summer
  assert.equal(documentDay(documentDateMs({ name: 'Avviso 2026-11-25.pdf' })), '2026-11-25');
  assert.equal(documentDay(documentDateMs({ name: 'Avviso 2026-07-01.pdf' })), '2026-07-01');
  assert.equal(documentDay(documentDateMs({ name: 'Avviso 31/12/2026.pdf' })), '2026-12-31');
  assert.equal(documentDay(documentDateMs({ name: 'Avviso 2026-01-01.pdf' })), '2026-01-01');
  // the first valid one counts
  assert.equal(nameDateMs('Comunicazione 2026-11-25 (sostituisce 2026-10-02).pdf'), day(2026, 11, 25));
  assert.equal(nameDateMs('Allegato 2026-14-01 a comunicazione 03/02/2026.pdf'), day(2026, 2, 3));
});

test('a name with a date that is not one, or with none, is dated like before', () => {
  const uploaded = { createdAt: { toMillis: () => day(2026, 11, 27) } };
  // not a real date: month 13, day 45, 31 April, 29 February of a common year, a year out of range
  for (const name of [
    'Comunicazione 2026-13-45.pdf',
    'Comunicazione 45-13-2026.pdf',
    'Comunicazione 2026-04-31.pdf',
    'Comunicazione 29/02/2026.pdf',
    'Comunicazione 1999-12-31.pdf',
    'Comunicazione 31-12-2100.pdf',
    'Comunicazione 2026-00-10.pdf'
  ]) {
    assert.equal(nameDateMs(name), null, name);
    assert.equal(documentDateMs({ name, ...uploaded }), day(2026, 11, 27), name);
  }
  // a leap day is one
  assert.equal(nameDateMs('Verbale 29-02-2028.pdf'), day(2028, 2, 29));
  // numbers that are not a date: part of a longer number, or no year, or mixed separators
  for (const name of [
    'Modulo 12026-11-25.pdf',
    'Pratica 20261125.pdf',
    'Comunicazione 25-11.pdf',
    'Comunicazione 2026-11/25.pdf',
    'Comunicazione 25-11-20269.pdf',
    'Policy mutui.pdf',
    ''
  ]) {
    assert.equal(nameDateMs(name), null, name);
  }
  assert.equal(nameDateMs(undefined), null);
  assert.equal(nameDateMs(null), null);
  assert.equal(nameDateMs(42), null);
  // no date in the name: the chain of the document itself, unchanged
  assert.equal(documentDateMs({ name: 'Policy mutui.pdf', ...uploaded }), day(2026, 11, 27));
  assert.equal(documentDateMs({ name: 'Policy mutui.pdf' }), null);
  assert.equal(
    documentDateMs({ name: 'Policy.pdf', createdAt: null, indexedAt: { toMillis: () => 42 } }),
    42
  );
});

test('documents uploaded the same day are sorted by the date in their names, newest first', () => {
  // the real case: a whole batch synced on one day, so every other date ties
  const synced = {
    createdAt: { toMillis: () => day(2026, 11, 27) },
    driveModifiedTime: '2026-11-27T07:00:00.000Z'
  };
  const documents = [
    { id: 'd1', name: 'Comunicazione - 2026-11-03 - Ferie.pdf' },
    { id: 'd2', name: 'Comunicazione - 2026-11-25 - Orari.pdf' },
    { id: 'd3', name: 'Comunicazione - 25-10-2026 - Sicurezza.pdf' },
    { id: 'd4', name: 'Comunicazione - 2026-11-12 - Premi.pdf' },
    { id: 'd5', name: 'Comunicazione - senza data.pdf' }
  ].map(d => ({ ...d, ...synced }));
  const sorted = documents
    .map(d => entry(d.id, d.name, { date: documentDateMs(d) }))
    .sort((x, y) => byRecent(x, y) || byName(x, y));
  // the undated one keeps the sync date (27/11), which is the latest of all
  assert.deepEqual(
    sorted.map(e => e.id),
    ['d5', 'd2', 'd4', 'd1', 'd3']
  );
  // and through the catalog entry of the panel and the selection of a list
  const catalog = documents.filter(d => d.id !== 'd5').map(d => catalogEntryOf(d, CATEGORIES));
  assert.deepEqual(
    selectDocuments(catalog, list()).map(e => e.id),
    ['d2', 'd4', 'd1', 'd3']
  );
});

test('the day of a document is the calendar day in Rome, and is read back as dd/mm/yyyy', () => {
  assert.equal(documentDay(Date.UTC(2026, 10, 25, 12)), '2026-11-25');
  // 23:30 UTC on the 24th is already the 25th in Rome (UTC+1 in winter)
  assert.equal(documentDay(Date.UTC(2026, 10, 24, 23, 30)), '2026-11-25');
  assert.equal(documentDay(null), null);
  assert.equal(documentDay(NaN), null);
  assert.equal(formatDocumentDay('2026-11-25'), '25/11/2026');
  assert.equal(formatDocumentDay('ieri'), '');
  assert.equal(formatDocumentDay(null), '');
});

test('"most recent first" puts undated documents last and leaves a tie to the caller', () => {
  const sorted = [
    entry('a', 'A', { date: day(2026, 1, 1) }),
    entry('n', 'N'),
    entry('b', 'B', { date: day(2026, 3, 1) }),
    entry('c', 'C', { date: day(2026, 1, 1) })
  ].sort((x, y) => byRecent(x, y) || byName(x, y));
  assert.deepEqual(
    sorted.map(e => e.id),
    ['b', 'a', 'c', 'n']
  );
  assert.equal(byRecent(entry('x', 'X', { date: 5 }), entry('y', 'Y', { date: 5 })), 0);
  // numbers in names are read as numbers
  assert.ok(byName(entry('2', 'Comunicazione 2'), entry('10', 'Comunicazione 10')) < 0);
});

// ── how many files ───────────────────────────────────────────────────────────

test('a listing is six files unless a number is asked for, and never more than fifty', () => {
  assert.equal(DEFAULT_LISTING_FILES, 6);
  assert.equal(MAX_LISTING_FILES, 50);
  assert.equal(clampListingLimit(20), 20);
  assert.equal(clampListingLimit('15'), 15);
  assert.equal(clampListingLimit(12.4), 12);
  assert.equal(clampListingLimit(51), 50);
  assert.equal(clampListingLimit(9999), 50);
  for (const bad of [0, -1, NaN, 'tanti', null, undefined, '']) {
    assert.equal(clampListingLimit(bad), 6, String(bad));
  }
  assert.equal(clampListingLimit(undefined, 10), 10);
});

test('the admin’s default for a listing is a whole number from 1 to 50, the factory six when it is not a number', () => {
  assert.equal(listingDefaultFilesOf(10), 10);
  assert.equal(listingDefaultFilesOf('12'), 12);
  assert.equal(listingDefaultFilesOf(1), 1);
  assert.equal(listingDefaultFilesOf(80), 50);
  for (const bad of [0, -3, NaN, 'molti', null, undefined, '']) {
    assert.equal(listingDefaultFilesOf(bad), DEFAULT_LISTING_FILES, String(bad));
  }
});

// ── a list in the settings ───────────────────────────────────────────────────

test('a list needs a safe id, everything else has a default', () => {
  assert.equal(normalizeDocumentList(null), null);
  assert.equal(normalizeDocumentList({ name: 'senza id' }), null);
  assert.equal(normalizeDocumentList({ id: 'ha spazi' }), null);
  assert.equal(normalizeDocumentList({ id: '../x' }), null);

  assert.deepEqual(normalizeDocumentList({ id: 'list-abc' }), {
    id: 'list-abc',
    name: 'list-abc',
    enabled: false,
    triggers: [],
    intro: '',
    emptyMessage: '',
    selection: 'rule',
    categories: [],
    nameContains: '',
    sort: 'recent',
    limit: 6,
    documentIds: [],
    driveSourceId: '',
    driveSourceName: '',
    drivePath: '',
    includeSubfolders: true
  });
});

test('what an admin typed is cleaned: limit between 1 and 50, no repeats, no blanks, fifty hand-picked files at most', () => {
  const clean = normalizeDocumentList({
    id: 'list-x',
    name: '  Moduli  ',
    enabled: true,
    triggers: ['moduli', 7, 'moduli mutuo'],
    selection: 'fixed',
    categories: ['Mutuo', ' mutuo ', '', 3, 'Direzione'],
    nameContains: '  Direzione ',
    sort: 'name',
    limit: 400,
    documentIds: ['a', 'b', 'a', '', '  ', ...Array.from({ length: 80 }, (_, i) => `d${i}`)]
  });
  assert.equal(clean.name, 'Moduli');
  assert.deepEqual(clean.triggers, ['moduli', 'moduli mutuo']);
  assert.equal(clean.selection, 'fixed');
  assert.deepEqual(clean.categories, ['Mutuo', 'Direzione']);
  assert.equal(clean.nameContains, 'Direzione');
  assert.equal(clean.sort, 'name');
  assert.equal(clean.limit, 50);
  assert.equal(clean.documentIds.length, MAX_FIXED_DOCUMENTS);
  assert.deepEqual(clean.documentIds.slice(0, 3), ['a', 'b', 'd0']);
  // anything unknown is the default
  const odd = normalizeDocumentList({ id: 'list-y', selection: 'magic', sort: 'caos', limit: 'x' });
  assert.equal(odd.selection, 'rule');
  assert.equal(odd.sort, 'recent');
  assert.equal(odd.limit, 6);
});

test('the lists of the settings are the array, cleaned; the first of two with one id wins; no array is no lists', () => {
  assert.deepEqual(normalizeDocumentLists({}), []);
  assert.deepEqual(normalizeDocumentLists(undefined), []);
  assert.deepEqual(normalizeDocumentLists({ noAiDocumentLists: 'no' }), []);
  const lists = normalizeDocumentLists({
    noAiDocumentLists: [
      { id: 'list-a', name: 'Prima' },
      null,
      { id: 'list-a', name: 'Doppia' },
      { id: 'list-b' }
    ]
  });
  assert.deepEqual(
    lists.map(l => l.name),
    ['Prima', 'list-b']
  );
  // an empty array is the admin's choice
  assert.deepEqual(normalizeDocumentLists({ noAiDocumentLists: [] }), []);
});

test('a new list is off, reads a Drive folder (none chosen yet), the defaults ready, and an id of its own', () => {
  const taken = [{ id: 'list-aaaaaaaa' }, { id: 'cmd-bbbbbbbb' }];
  const created = createDocumentList(taken);
  assert.match(created.id, /^list-[a-z0-9]{8}$/);
  assert.ok(!taken.some(item => item.id === created.id));
  assert.equal(created.enabled, false);
  assert.equal(created.selection, 'drive');
  assert.equal(created.driveSourceId, '');
  assert.equal(created.includeSubfolders, true);
  // with no folder chosen it cannot run, so the panel will not let it be switched on
  assert.equal(isDocumentListRunnable(created), false);
  assert.equal(isDocumentListRunnable({ ...created, driveSourceId: 'src1' }), true);
  // a stored list without `selection` is still a rule: only the factory changed
  assert.equal(normalizeDocumentList({ id: 'list-old' }).selection, 'rule');
  assert.equal(created.sort, 'recent');
  assert.equal(created.limit, 6);
  assert.deepEqual(created.triggers, []);
  assert.deepEqual(created.documentIds, []);
  // the id of a command never collides: they have another prefix, and `newDocumentListId` skips any taken one
  for (let i = 0; i < 20; i++) assert.ok(newDocumentListId(taken).startsWith('list-'));
});

test('with no Drive folder connected a new list starts with hand-picked files (none yet) instead', () => {
  const taken = [{ id: 'list-aaaaaaaa' }];
  const created = createDocumentList(taken, { driveConnected: false });
  assert.equal(created.selection, 'fixed');
  assert.deepEqual(created.documentIds, []);
  assert.equal(created.enabled, false);
  assert.equal(created.sort, 'recent');
  assert.equal(created.limit, 6);
  assert.equal(isDocumentListRunnable(created), false);
  assert.equal(isDocumentListRunnable({ ...created, documentIds: ['a'] }), true);
  // explicitly connected, or no option at all: the Drive folder
  assert.equal(createDocumentList(taken, { driveConnected: true }).selection, 'drive');
  assert.equal(createDocumentList(taken, {}).selection, 'drive');
  // the option is not stored on the list, and the stored shapes are untouched
  assert.equal('driveConnected' in created, false);
  assert.equal(normalizeDocumentList({ id: 'list-old', selection: 'fixed' }).selection, 'fixed');
  assert.equal(normalizeDocumentList({ id: 'list-old', selection: 'drive' }).selection, 'drive');
  assert.equal(normalizeDocumentList({ id: 'list-old', selection: 'other' }).selection, 'rule');
});

test('the card title is the list’s name; the empty message is the admin’s, else a default with the name', () => {
  assert.equal(listTitle(list({ name: ' Ultime comunicazioni ' })), 'Ultime comunicazioni');
  assert.equal(listTitle(list()), 'Comunicazioni');
  assert.equal(listTitle({}), 'File disponibili');
  // a list saved when it still had a separate title: the title is dropped, the name is the heading
  const old = normalizeDocumentList({ id: 'list-old', name: 'Comunicazioni', title: 'Vecchio titolo' });
  assert.equal('title' in old, false);
  assert.equal(listTitle(old), 'Comunicazioni');
  assert.equal(listTitle({ name: 'Comunicazioni', title: 'Vecchio titolo' }), 'Comunicazioni');
  assert.ok(defaultEmptyMessage(list()).includes('«Comunicazioni»'));
});

test('the row of a rule says what it picks: categories, a word in the name, both, or every document', () => {
  const rule = extra => list({ selection: 'rule', limit: 8, ...extra });
  assert.equal(documentListSummary(rule()), 'tutti i documenti · più recenti, fino a 8');
  assert.equal(
    documentListSummary(rule({ categories: ['Mutuo', 'Policy banca'] })),
    'Mutuo, Policy banca · più recenti, fino a 8'
  );
  assert.equal(
    documentListSummary(rule({ nameContains: 'Comunicazione' })),
    'nome contiene "Comunicazione" · più recenti, fino a 8'
  );
  assert.equal(
    documentListSummary(rule({ categories: ['Mutuo'], nameContains: 'X' })),
    'Mutuo · nome contiene "X" · più recenti, fino a 8'
  );
  assert.equal(documentListSummary(rule({ sort: 'name' })), 'tutti i documenti · per nome, fino a 8');
  assert.equal(
    documentListSummary(rule({ nameContains: 'Direzione', sort: 'name', limit: 1 })),
    'nome contiene "Direzione" · per nome, fino a 1'
  );
  // a name filter of blanks is no filter (the list is normalized the same way)
  assert.equal(
    documentListSummary({ ...rule(), nameContains: '   ' }),
    'tutti i documenti · più recenti, fino a 8'
  );
});

test('the row of a hand-made list says how many documents were chosen, whatever the rule fields hold', () => {
  const fixed = documentIds =>
    list({ selection: 'fixed', documentIds, categories: ['Mutuo'], nameContains: 'X' });
  assert.equal(documentListSummary(fixed([])), 'Scelti a mano · nessun documento');
  assert.equal(documentListSummary(fixed(['a'])), 'Scelti a mano · 1 documento');
  assert.equal(documentListSummary(fixed(['a', 'b', 'c'])), 'Scelti a mano · 3 documenti');
});

test('a Drive list is kept with its folder: source, path inside it, subfolders on unless said otherwise', () => {
  const clean = normalizeDocumentList({
    id: 'list-drive',
    selection: 'drive',
    driveSourceId: ' 1AbC_dEf-123 ',
    driveSourceName: '  Comunicazioni ',
    drivePath: '/Direzione//2026/',
    includeSubfolders: false,
    sort: 'name',
    limit: 30
  });
  assert.equal(clean.selection, 'drive');
  assert.equal(clean.driveSourceId, '1AbC_dEf-123');
  assert.equal(clean.driveSourceName, 'Comunicazioni');
  assert.equal(clean.drivePath, 'Direzione/2026');
  assert.equal(clean.includeSubfolders, false);
  assert.equal(clean.sort, 'name');
  assert.equal(clean.limit, 30);
  // the fields are there whatever the selection: choosing "Scelti a mano" and back keeps the folder
  const back = normalizeDocumentList({ ...clean, selection: 'fixed' });
  assert.equal(back.driveSourceId, '1AbC_dEf-123');
  assert.equal(back.drivePath, 'Direzione/2026');
  // anything that is not a Drive id, a string or `false` is the default
  const odd = normalizeDocumentList({
    id: 'list-odd',
    selection: 'drive',
    driveSourceId: '../etc/passwd',
    driveSourceName: 7,
    drivePath: ['Direzione'],
    includeSubfolders: 'no'
  });
  assert.equal(odd.selection, 'drive');
  assert.equal(odd.driveSourceId, '');
  assert.equal(odd.driveSourceName, '');
  assert.equal(odd.drivePath, '');
  assert.equal(odd.includeSubfolders, true);
  // a name is as long as 200 characters at most
  assert.equal(
    normalizeDocumentList({ id: 'list-long', driveSourceName: 'x'.repeat(500) }).driveSourceName.length,
    200
  );
});

test('a list stored before Drive folders existed reads as it did: same selection, the new fields at their defaults', () => {
  for (const selection of ['rule', 'fixed', undefined]) {
    const old = normalizeDocumentList({
      id: 'list-old',
      selection,
      categories: ['Mutuo'],
      nameContains: 'x',
      limit: 12,
      documentIds: ['a']
    });
    assert.equal(old.selection, selection ?? 'rule');
    assert.equal(old.driveSourceId, '');
    assert.equal(old.drivePath, '');
    assert.equal(old.includeSubfolders, true);
    assert.deepEqual(old.categories, ['Mutuo']);
    assert.equal(old.limit, 12);
    assert.deepEqual(old.documentIds, ['a']);
  }
  assert.equal(normalizeDocumentList({ id: 'list-x', selection: 'magic' }).selection, 'rule');
});

test('a Drive path has no empty folder names, and keeps the names as Drive spells them', () => {
  assert.equal(cleanDrivePath(''), '');
  assert.equal(cleanDrivePath(undefined), '');
  assert.equal(cleanDrivePath('/'), '');
  assert.equal(cleanDrivePath('Direzione'), 'Direzione');
  assert.equal(cleanDrivePath('//Direzione///2026/ '), 'Direzione/2026');
  assert.equal(cleanDrivePath('Direzione Generale/Circolari 2026'), 'Direzione Generale/Circolari 2026');
  assert.equal(drivePathLabel('Direzione/2026'), 'Direzione / 2026');
});

test('the row of a Drive list names the folder, the subfolder when there is one, the order and the limit', () => {
  const drive = extra =>
    list({
      selection: 'drive',
      driveSourceId: 'src-a',
      driveSourceName: 'Comunicazioni',
      limit: 30,
      ...extra
    });
  assert.equal(documentListSummary(drive()), 'Cartella Drive «Comunicazioni» · più recenti, fino a 30');
  assert.equal(
    documentListSummary(drive({ drivePath: 'Direzione/2026', sort: 'name', limit: 1 })),
    'Cartella Drive «Comunicazioni / Direzione / 2026» · per nome, fino a 1'
  );
  assert.equal(
    documentListSummary(drive({ includeSubfolders: false })),
    'Cartella Drive «Comunicazioni» (senza sottocartelle) · più recenti, fino a 30'
  );
  // no folder chosen yet
  assert.equal(
    documentListSummary(list({ selection: 'drive', limit: 30 })),
    'Cartella Drive · nessuna cartella scelta'
  );
  // the connected folders, once known, give the name as it is today, and say when the folder is gone
  const sources = [{ id: 'src-a', name: 'Comunicazioni 2026' }];
  assert.equal(
    documentListSummary(drive(), sources),
    'Cartella Drive «Comunicazioni 2026» · più recenti, fino a 30'
  );
  assert.equal(
    documentListSummary(drive({ drivePath: 'Direzione', includeSubfolders: false }), []),
    'Cartella Drive «Comunicazioni / Direzione» (non più collegata, senza sottocartelle) · più recenti, fino a 30'
  );
  // a folder saved without its name still gets a row
  assert.equal(
    documentListSummary(drive({ driveSourceName: '' })),
    'Cartella Drive «cartella senza nome» · più recenti, fino a 30'
  );
  // the other kinds of list read as before when the sources are given
  assert.equal(
    documentListSummary(list({ selection: 'rule', limit: 8 }), sources),
    'tutti i documenti · più recenti, fino a 8'
  );
});

// ── which message shows a list ───────────────────────────────────────────────

test('a message shows a list only when it is exactly one of its words, as for a command', () => {
  const lists = [list({ triggers: ['comunicazioni', 'ultime comunicazioni'] })];
  for (const text of ['comunicazioni', 'Comunicazioni?', '  ULTIME   comunicazioni. ', 'comunicazioni!!']) {
    assert.equal(documentListFor(text, lists)?.id, 'list-comunic', text);
  }
  for (const text of ['comunicazioni di ottobre', 'le comunicazioni', '', '   ', 'comunicazione']) {
    assert.equal(documentListFor(text, lists), null, text);
  }
  assert.equal(documentListFor('comunicazioni', [], null), null);
  assert.equal(documentListFor('comunicazioni', undefined), null);
});

test('a list that is off, or fixed with no document, does not answer', () => {
  const words = ['comunicazioni'];
  assert.equal(documentListFor('comunicazioni', [list({ triggers: words, enabled: false })]), null);
  const empty = list({ triggers: words, selection: 'fixed', documentIds: [] });
  assert.equal(isDocumentListRunnable(empty), false);
  assert.equal(isDocumentListOn(empty), false);
  assert.equal(documentListFor('comunicazioni', [empty]), null);
  const chosen = list({ triggers: words, selection: 'fixed', documentIds: ['a'] });
  assert.equal(isDocumentListOn(chosen), true);
  assert.equal(documentListFor('comunicazioni', [chosen])?.id, 'list-comunic');
  // a rule always can run: it may match nothing, and then says so
  assert.equal(isDocumentListRunnable(list()), true);
});

test('a Drive list needs a folder to run, and one whose folder is gone still runs (it shows nothing)', () => {
  const drive = extra => list({ selection: 'drive', ...extra });
  assert.equal(isDocumentListRunnable(drive()), false);
  assert.equal(isDocumentListRunnable(drive({ driveSourceId: 'src-a' })), true);
  // rules and hand-made lists are judged as before
  assert.equal(isDocumentListRunnable(list({ selection: 'rule' })), true);
  assert.equal(isDocumentListRunnable(list({ selection: 'fixed' })), false);
  assert.equal(isDocumentListRunnable(list({ selection: 'fixed', documentIds: ['a'] })), true);
  assert.equal(isDocumentListRunnable(null), false);

  // on only when switched on and able to run: its words go to the model otherwise
  const without = drive({ triggers: ['comunicazioni'] });
  assert.equal(isDocumentListOn(without), false);
  assert.equal(documentListFor('comunicazioni', [without]), null);
  const full = drive({ triggers: ['comunicazioni'], driveSourceId: 'src-a' });
  assert.equal(isDocumentListOn(full), true);
  assert.equal(documentListFor('comunicazioni', [full]), full);
  assert.equal(documentListFor('qualsiasi cosa', [full], full.id), full);
  assert.equal(isDocumentListOn({ ...full, enabled: false }), false);
});

test('a shortcut that names a list shows it whatever the text says, if it exists and is on', () => {
  const lists = [list({ triggers: ['comunicazioni'] }), list({ id: 'list-off', enabled: false })];
  assert.equal(documentListFor('una frase qualunque', lists, 'list-comunic')?.id, 'list-comunic');
  assert.equal(documentListFor('comunicazioni', lists, 'list-altro'), null);
  assert.equal(documentListFor('comunicazioni', lists, 'list-off'), null);
  // the id of a command is nothing to a list: the text goes on to the model
  assert.equal(documentListFor('comunicazioni', lists, 'cmd-12345678'), null);
});

test('with two lists sharing a word, the first of the list answers', () => {
  const lists = [list({ id: 'list-1', triggers: ['moduli'] }), list({ id: 'list-2', triggers: ['Moduli?'] })];
  assert.equal(documentListFor('moduli', lists)?.id, 'list-1');
});

test('a shortcut writes the list’s first word in the chat, or its name, as it does for a command', () => {
  assert.equal(documentListText(list({ triggers: ['  ', 'comunicazioni', 'altro'] })), 'comunicazioni');
  assert.equal(documentListText(list({ triggers: [] })), 'Comunicazioni');
  assert.equal(documentListText(undefined), '');
});

// ── words shared with a command, or with another list ────────────────────────

const command = (extra = {}) =>
  normalizeCommand({ id: 'cmd-erogato', name: 'Erogato', enabled: true, triggers: ['erogato'], ...extra });

test('a word of a command cannot be given to a list, nor the other way round, nor to two lists', () => {
  const commands = [command()];
  const others = [...commands, list({ id: 'list-uno', name: 'Moduli', triggers: ['moduli'] })];

  const mine = claimTriggers(['Erogato?', 'moduli', 'comunicazioni', 'comunicazioni '], others);
  assert.deepEqual(mine.triggers, ['comunicazioni']);
  assert.deepEqual(
    mine.rejected.map(r => [r.trigger, r.owner]),
    [
      ['Erogato?', 'Erogato'],
      ['moduli', 'Moduli']
    ]
  );

  // the commands' panel is given the lists too, and refuses their words
  const forCommand = claimTriggers(['moduli', 'nuovo'], [list({ triggers: ['Moduli'] })]);
  assert.deepEqual(forCommand.triggers, ['nuovo']);
  assert.equal(forCommand.rejected[0].owner, 'Comunicazioni');
});

test('a clash across a command and a list is reported against both', () => {
  const clashes = triggerCollisions([
    command({ triggers: ['moduli'] }),
    list({ triggers: ['Moduli.'] }),
    list({ id: 'list-2' })
  ]);
  assert.equal(clashes.length, 1);
  assert.deepEqual(clashes[0].commandIds, ['cmd-erogato', 'list-comunic']);
});

test('if a word did reach a command and a list, the command runs: it is looked for first', () => {
  const commands = [command({ triggers: ['moduli'], connectionId: 'conn1', sql: 'SELECT 1' })];
  const lists = [list({ triggers: ['moduli'] })];
  // useConversation: the command, and only without one the list
  const found = commandFor('moduli', commands) ?? documentListFor('moduli', lists);
  assert.equal(found.id, 'cmd-erogato');
  // a shortcut naming the list is not stopped by the command: the command ignores an id that is not its own
  assert.equal(commandFor('moduli', commands, 'list-comunic'), null);
  assert.equal(documentListFor('moduli', lists, 'list-comunic')?.id, 'list-comunic');
});

// ── which documents a list picks ─────────────────────────────────────────────

const CATALOG = [
  entry('c-0910', 'Comunicazione 10-09.pdf', { categories: ['Comunicazioni'], date: day(2026, 9, 10) }),
  entry('c-1125', 'Comunicazione Direzione 25-11.pdf', {
    categories: ['Comunicazioni', 'Direzione'],
    date: day(2026, 11, 25)
  }),
  entry('c-1112', 'Comunicazione Direzione 12-11.pdf', {
    categories: ['Comunicazioni', 'Direzione'],
    date: day(2026, 11, 12),
    mode: 'archive'
  }),
  entry('c-1124', 'Comunicazione 24-11.pdf', { categories: ['Comunicazioni'], date: day(2026, 11, 24) }),
  entry('c-nodate', 'Comunicazione senza data.pdf', { categories: ['Comunicazioni'] }),
  entry('mod-1', 'Modulo privacy.pdf', {
    categories: ['Modulistica', 'Mutuo'],
    date: day(2026, 8, 1),
    mode: 'archive'
  }),
  entry('mod-2', 'Delega.pdf', { categories: ['Modulistica'], date: day(2026, 10, 1), mode: 'archive' }),
  entry('policy', 'Policy mutui.pdf', { categories: ['Mutuo'], date: day(2026, 7, 7) })
];
const pick = (extra, catalog = CATALOG) =>
  selectDocuments(catalog, list(extra), { categories: CATEGORIES }).map(e => e.id);

test('a rule picks the most recent documents of a category, studied and archive-only alike, newest first', () => {
  assert.deepEqual(pick({ categories: ['Comunicazioni'], limit: 20 }), [
    'c-1125',
    'c-1124',
    'c-1112',
    'c-0910',
    'c-nodate'
  ]);
  // "le ultime 3": the three newest, not the first three in the catalog
  assert.deepEqual(pick({ categories: ['Comunicazioni'], limit: 3 }), ['c-1125', 'c-1124', 'c-1112']);
});

test('a rule with several categories takes a document that has any of them; with none it takes every document', () => {
  assert.deepEqual(pick({ categories: ['Modulistica', 'Mutuo'], limit: 20 }), ['mod-2', 'mod-1', 'policy']);
  assert.equal(pick({ categories: [], limit: 50 }).length, CATALOG.length);
  // the default limit is six
  assert.equal(pick({ categories: [] }).length, 6);
});

test('a rule can ask for a word in the name, with capitals, accents and punctuation not mattering', () => {
  assert.deepEqual(pick({ nameContains: 'direzione', limit: 20 }), ['c-1125', 'c-1112']);
  assert.deepEqual(pick({ nameContains: 'DIREZIONE', categories: ['Direzione'], limit: 20 }), [
    'c-1125',
    'c-1112'
  ]);
  assert.deepEqual(pick({ nameContains: 'direzione 25 11' }), ['c-1125']);
  assert.deepEqual(pick({ nameContains: 'inesistente' }), []);
  // the word and the category together: both must hold
  assert.deepEqual(pick({ nameContains: 'privacy', categories: ['Comunicazioni'] }), []);
});

test('a rule can sort by name, with the numbers read as numbers', () => {
  const numbered = [2, 10, 1].map(n => entry(`n${n}`, `Circolare ${n}.pdf`));
  assert.deepEqual(
    selectDocuments(numbered, list({ sort: 'name' })).map(e => e.id),
    ['n1', 'n2', 'n10']
  );
  assert.deepEqual(pick({ categories: ['Modulistica'], sort: 'name' }), ['mod-2', 'mod-1']);
});

test('a category taken off the admins’ list matches nothing, it does not turn the rule into "every document"', () => {
  const stale = list({ categories: ['Vecchia'] });
  assert.deepEqual(selectDocuments(CATALOG, stale, { categories: CATEGORIES }), []);
  // one still there and one gone: the one that is there counts
  assert.deepEqual(pick({ categories: ['Vecchia', 'Modulistica'], limit: 20 }), ['mod-2', 'mod-1']);
  // spelled differently in the settings: the list's spelling wins
  assert.deepEqual(pick({ categories: ['modulistica'], limit: 20 }), ['mod-2', 'mod-1']);
});

test('a hand-made list is in the order chosen, skips what is gone and does not repeat', () => {
  assert.deepEqual(
    pick({ selection: 'fixed', documentIds: ['policy', 'cancellato', 'c-1125', 'policy', 'mod-1'] }),
    ['policy', 'c-1125', 'mod-1']
  );
  assert.deepEqual(pick({ selection: 'fixed', documentIds: ['cancellato'] }), []);
  // the rule's fields mean nothing to it
  assert.deepEqual(
    pick({ selection: 'fixed', documentIds: ['mod-1'], categories: ['Comunicazioni'], limit: 1 }),
    ['mod-1']
  );
  // no list, no documents, no catalog: nothing, and no error
  assert.deepEqual(selectDocuments(CATALOG, null), []);
  assert.deepEqual(selectDocuments(undefined, list()), []);
});

test('a hand-made list of fifty is shown whole, and no list ever shows more than fifty', () => {
  const many = Array.from({ length: 70 }, (_, i) =>
    entry(`d${i}`, `Doc ${i}.pdf`, { date: day(2026, 1, 1) + i })
  );
  const fixed = list({ selection: 'fixed', documentIds: many.map(e => e.id) });
  assert.equal(fixed.documentIds.length, 50);
  assert.equal(selectDocuments(many, fixed).length, 50);
  assert.equal(selectDocuments(many, list({ limit: 50 })).length, 50);
  assert.equal(selectDocuments(many, { ...list(), limit: 9000 }).length, 50);
});

// ── a Google Drive folder ────────────────────────────────────────────────────

// two connected folders, the way the sync leaves their documents: `drivePath` is the subfolder inside the source
// ('' = its own folder), `driveSourceIds` the sources a file belongs to
const driveEntry = (id, name, source, path, extra = {}) =>
  entry(id, name, { driveSourceIds: [source], drivePath: path, ...extra });
const DRIVE_CATALOG = [
  driveEntry('r-1125', 'Circolare 25-11.pdf', 'src-a', '', { date: day(2026, 11, 25) }),
  driveEntry('r-1001', 'Circolare 01-10.pdf', 'src-a', '', { date: day(2026, 10, 1), mode: 'archive' }),
  driveEntry('d-1120', 'Direzione 20-11.pdf', 'src-a', 'Direzione', { date: day(2026, 11, 20) }),
  driveEntry('d-0501', 'Direzione 01-05.pdf', 'src-a', 'Direzione', { date: day(2026, 5, 1) }),
  driveEntry('d26-1110', 'Direzione 10-11.pdf', 'src-a', 'Direzione/2026', { date: day(2026, 11, 10) }),
  driveEntry('d26-nodate', 'Direzione senza data.pdf', 'src-a', 'Direzione/2026'),
  driveEntry('d25-1201', 'Direzione 01-12-2025.pdf', 'src-a', 'Direzione/2025', { date: day(2025, 12, 1) }),
  // a folder named almost the same: it is not inside «Direzione»
  driveEntry('dg-1', 'Direzione Generale.pdf', 'src-a', 'Direzione Generale', { date: day(2026, 11, 29) }),
  driveEntry('m-1', 'Moduli.pdf', 'src-a', 'Moduli/Mutui', { date: day(2026, 3, 3) }),
  // another folder, with a path of the same name
  driveEntry('b-1', 'Altra cartella 1.pdf', 'src-b', '', { date: day(2026, 11, 30) }),
  driveEntry('b-2', 'Altra cartella 2.pdf', 'src-b', 'Direzione', { date: day(2026, 11, 28) }),
  // reached from both folders
  entry('both', 'Doppio.pdf', {
    driveSourceIds: ['src-a', 'src-b'],
    drivePath: 'Direzione',
    date: day(2026, 11, 15)
  }),
  // not from Drive at all, and an entry with no Drive fields (a catalog from before they existed)
  entry('up-1', 'Caricato a mano.pdf', { date: day(2026, 11, 29), driveSourceIds: [], drivePath: '' }),
  entry('old-1', 'Senza campi Drive.pdf', { date: day(2026, 11, 27) })
];
const fromDrive = (extra, catalog = DRIVE_CATALOG) =>
  pick({ selection: 'drive', driveSourceId: 'src-a', limit: 50, ...extra }, catalog);

test('a Drive list shows the documents of its folder, studied and archive-only, newest first, undated last', () => {
  // the whole source: its own files and every subfolder; nothing from another folder or from no folder
  assert.deepEqual(fromDrive(), [
    'dg-1',
    'r-1125',
    'd-1120',
    'both',
    'd26-1110',
    'r-1001',
    'd-0501',
    'm-1',
    'd25-1201',
    'd26-nodate'
  ]);
  // another folder has its own documents, and a file reached from both is in both
  assert.deepEqual(fromDrive({ driveSourceId: 'src-b' }), ['b-1', 'b-2', 'both']);
});

test('a Drive list can be the source’s own files only, or a subfolder with or without the folders below it', () => {
  // the source's own folder alone: no subfolder
  assert.deepEqual(fromDrive({ includeSubfolders: false }), ['r-1125', 'r-1001']);
  // «Direzione» and everything below it
  assert.deepEqual(fromDrive({ drivePath: 'Direzione' }), [
    'd-1120',
    'both',
    'd26-1110',
    'd-0501',
    'd25-1201',
    'd26-nodate'
  ]);
  // «Direzione» alone
  assert.deepEqual(fromDrive({ drivePath: 'Direzione', includeSubfolders: false }), [
    'd-1120',
    'both',
    'd-0501'
  ]);
  // a deeper path, with or without anything below it
  assert.deepEqual(fromDrive({ drivePath: 'Direzione/2026' }), ['d26-1110', 'd26-nodate']);
  assert.deepEqual(fromDrive({ drivePath: 'Direzione/2026', includeSubfolders: false }), [
    'd26-1110',
    'd26-nodate'
  ]);
  // a folder with no file of its own, only subfolders: empty alone, full with them
  assert.deepEqual(fromDrive({ drivePath: 'Moduli', includeSubfolders: false }), []);
  assert.deepEqual(fromDrive({ drivePath: 'Moduli' }), ['m-1']);
  // a path matches whole folder names: «Direzione» is not «Direzione Generale», and the reverse
  assert.ok(!fromDrive({ drivePath: 'Direzione' }).includes('dg-1'));
  assert.deepEqual(fromDrive({ drivePath: 'Direzione Generale' }), ['dg-1']);
  assert.deepEqual(fromDrive({ drivePath: 'Direzione Gen' }), []);
  // the same path in the other folder is another set of files
  assert.deepEqual(fromDrive({ driveSourceId: 'src-b', drivePath: 'Direzione' }), ['b-2', 'both']);
  // a path that does not exist, or that was typed with stray slashes
  assert.deepEqual(fromDrive({ drivePath: 'Inesistente' }), []);
  assert.deepEqual(fromDrive({ drivePath: '/Direzione/2026/' }), ['d26-1110', 'd26-nodate']);
});

test('a Drive list whose folder was removed, or that has none yet, matches nothing, not every document', () => {
  // the server takes a source's documents out of the archive with it, so no entry names it any more
  assert.deepEqual(fromDrive({ driveSourceId: 'src-removed' }), []);
  assert.deepEqual(fromDrive({ driveSourceId: '' }), []);
  // a document that left the folder (the sync took the source off its `driveSourceIds`) is gone from the list
  const left = DRIVE_CATALOG.map(e => (e.id === 'r-1125' ? { ...e, driveSourceIds: [] } : e));
  assert.ok(!fromDrive({}, left).includes('r-1125'));
  // an empty catalog is an empty list, and no error
  assert.deepEqual(fromDrive({}, []), []);
});

test('a Drive list is sorted and cut like a rule: most recent or by name, the first `limit`', () => {
  assert.deepEqual(fromDrive({ limit: 3 }), ['dg-1', 'r-1125', 'd-1120']);
  assert.deepEqual(fromDrive({ drivePath: 'Direzione', sort: 'name', includeSubfolders: false }), [
    'd-0501',
    'd-1120',
    'both'
  ]);
  assert.deepEqual(fromDrive({ drivePath: 'Direzione', sort: 'name', limit: 2 }), ['d-0501', 'd25-1201']);
  // six unless said otherwise, and never more than fifty
  assert.equal(pick({ selection: 'drive', driveSourceId: 'src-a' }, DRIVE_CATALOG).length, 6);
  const many = Array.from({ length: 70 }, (_, i) =>
    driveEntry(`n${i}`, `Doc ${i}.pdf`, 'src-a', '', { date: day(2026, 1, 1) + i })
  );
  assert.equal(fromDrive({ limit: 50 }, many).length, 50);
  assert.equal(
    selectDocuments(many, { ...list({ selection: 'drive', driveSourceId: 'src-a' }), limit: 9000 }).length,
    50
  );
  // the rule's fields mean nothing to it
  assert.deepEqual(fromDrive({ categories: ['Mutuo'], nameContains: 'inesistente', limit: 3 }), [
    'dg-1',
    'r-1125',
    'd-1120'
  ]);
  // and the lists that are not Drive ones ignore the Drive fields
  assert.deepEqual(
    pick({ selection: 'fixed', documentIds: ['m-1'], driveSourceId: 'src-b' }, DRIVE_CATALOG),
    ['m-1']
  );
  assert.equal(
    pick({ categories: [], driveSourceId: 'src-b', limit: 50 }, DRIVE_CATALOG).length,
    DRIVE_CATALOG.length
  );
});

test('the subfolders to choose from are the ones that appear in the documents’ paths, with the folders on the way', () => {
  assert.deepEqual(driveSubfolders(DRIVE_CATALOG, 'src-a'), [
    'Direzione',
    'Direzione/2025',
    'Direzione/2026',
    'Direzione Generale',
    'Moduli',
    'Moduli/Mutui'
  ]);
  assert.deepEqual(driveSubfolders(DRIVE_CATALOG, 'src-b'), ['Direzione']);
  assert.deepEqual(driveSubfolders(DRIVE_CATALOG, 'src-removed'), []);
  assert.deepEqual(driveSubfolders(DRIVE_CATALOG, ''), []);
  assert.deepEqual(driveSubfolders(undefined, 'src-a'), []);
  // numbers are read as numbers, like in a file manager
  const numbered = ['10', '2', '1'].map(n => driveEntry(`n${n}`, `${n}.pdf`, 'src-a', `Anno ${n}`));
  assert.deepEqual(driveSubfolders(numbered, 'src-a'), ['Anno 1', 'Anno 2', 'Anno 10']);

  const folders = driveSubfolders(DRIVE_CATALOG, 'src-a');
  assert.equal(hasSubfoldersBelow(folders, ''), true);
  assert.equal(hasSubfoldersBelow(folders, 'Direzione'), true);
  assert.equal(hasSubfoldersBelow(folders, 'Direzione/2026'), false);
  assert.equal(hasSubfoldersBelow(folders, 'Direzione Generale'), false);
  assert.equal(hasSubfoldersBelow([], ''), false);

  assert.equal(isInDriveFolder(DRIVE_CATALOG[0], { driveSourceId: 'src-a' }), true);
  assert.equal(isInDriveFolder(DRIVE_CATALOG[0], { driveSourceId: '' }), false);
  assert.equal(isInDriveFolder(DRIVE_CATALOG[0], undefined), false);
  assert.equal(isInDriveFolder(null, { driveSourceId: 'src-a' }), false);
});

test('switching a hand-made list to a Drive folder: the folder its documents all come from, if there is one', () => {
  const folder = ids => driveFolderOfDocuments(DRIVE_CATALOG, ids);
  assert.deepEqual(folder(['d-1120', 'd-0501']), { driveSourceId: 'src-a', drivePath: 'Direzione' });
  assert.deepEqual(folder(['r-1125', 'r-1001']), { driveSourceId: 'src-a', drivePath: '' });
  // a file reached from two folders counts for the one they all share
  assert.deepEqual(folder(['d-1120', 'both']), { driveSourceId: 'src-a', drivePath: 'Direzione' });
  assert.deepEqual(folder(['b-2', 'both']), { driveSourceId: 'src-b', drivePath: 'Direzione' });
  // a file that is gone is left out of the reckoning
  assert.deepEqual(folder(['d-1120', 'cancellato']), { driveSourceId: 'src-a', drivePath: 'Direzione' });
  // none, or none left: nothing to preselect
  assert.equal(folder([]), null);
  assert.equal(folder(['cancellato']), null);
  // different paths, different folders, or one that is not from Drive
  assert.equal(folder(['d-1120', 'd26-1110']), null);
  assert.equal(folder(['d-1120', 'b-2']), null);
  assert.equal(folder(['d-1120', 'up-1']), null);
  assert.equal(folder(['up-1']), null);
  assert.equal(folder(['old-1']), null);
  assert.equal(driveFolderOfDocuments(undefined, ['a']), null);
});

test('the panel’s preview sees what the chat will see: a Firestore document becomes the same entry', () => {
  const entryOf = catalogEntryOf(
    {
      id: 'drive-1',
      name: 'Comunicazione.pdf',
      mode: 'archive',
      categories: ['Direzione', 'Vecchia'],
      driveModifiedTime: '2026-11-25T08:00:00Z',
      createdAt: { toMillis: () => day(2026, 12, 1) }
    },
    CATEGORIES
  );
  assert.deepEqual(entryOf, {
    id: 'drive-1',
    name: 'Comunicazione.pdf',
    mode: 'archive',
    categories: ['Direzione'],
    date: Date.parse('2026-11-25T08:00:00Z'),
    driveSourceIds: [],
    drivePath: ''
  });
  assert.equal(catalogEntryOf({ id: 'x', name: 'X' }, CATEGORIES).mode, 'studied');
});

test('a Drive document keeps its sources and its folder in the entry, a document that is not from Drive has none', () => {
  const drive = catalogEntryOf(
    {
      id: 'drive-1',
      name: 'Comunicazione.pdf',
      source: 'drive',
      driveSourceIds: ['src-a', 'src-b'],
      drivePath: 'Direzione/2026'
    },
    CATEGORIES
  );
  assert.deepEqual(drive.driveSourceIds, ['src-a', 'src-b']);
  assert.equal(drive.drivePath, 'Direzione/2026');
  const uploaded = catalogEntryOf(
    { id: 'up-1', name: 'Logo.png', driveSourceIds: 'no', drivePath: 7 },
    CATEGORIES
  );
  assert.deepEqual(uploaded.driveSourceIds, []);
  assert.equal(uploaded.drivePath, '');
});

// ── the reply ────────────────────────────────────────────────────────────────

/** Runs the reply of a list and returns what it did, in order. */
async function reply(listExtra, { settings = { documentCategories: CATEGORIES } } = {}) {
  const events = [];
  let text = '';
  let done;
  await streamDocumentListReply({
    documentList: list(listExtra),
    settings,
    onActivityStart: (id, payload) => events.push(['start', id, payload]),
    onActivityEnd: (id, payload) => events.push(['end', id, payload]),
    onReplyStart: () => events.push(['reply']),
    onChunk: chunk => {
      text += chunk;
    },
    onDone: info => {
      done = info;
    }
  });
  return { events, text, done, end: events.find(e => e[0] === 'end')?.[2] };
}

test('a list that matches shows a listing card, then its intro, with no model: zero tokens, the list’s name in history', async () => {
  world.catalog = CATALOG;
  const { events, text, done, end } = await reply({
    name: 'Comunicazioni di Direzione',
    intro: 'Ecco le ultime comunicazioni.',
    categories: ['Comunicazioni'],
    limit: 2
  });

  assert.equal(events[0][0], 'start');
  assert.equal(events[0][2].kind, 'file_choice');
  assert.equal(end.outcome, 'done');
  assert.equal(end.reason, 'listing');
  assert.equal(end.label, 'Comunicazioni di Direzione');
  assert.deepEqual(end.files, [
    { documentId: 'c-1125', documentName: 'Comunicazione Direzione 25-11.pdf', documentDate: '2026-11-25' },
    { documentId: 'c-1124', documentName: 'Comunicazione 24-11.pdf', documentDate: '2026-11-24' }
  ]);
  // the card comes before the line, as the model's own listing does, and the reply is a normal one
  assert.ok(events.findIndex(e => e[0] === 'end') < events.findIndex(e => e[0] === 'reply'));
  assert.equal(text, 'Ecco le ultime comunicazioni.');

  assert.equal(done.model, 'elenco');
  assert.equal(done.model, DOCUMENT_LIST_MODEL);
  assert.equal(done.command, 'Comunicazioni di Direzione');
  assert.deepEqual(done.usage, { input: 0, output: 0, thinking: 0 });
  assert.equal(done.error, undefined);
  assert.ok(Number.isFinite(done.durationMs));
  assert.equal(world.calls, 1);
});

test('without an intro the line says how many files, and the card is headed by the list’s name', async () => {
  world.catalog = CATALOG;
  const many = await reply({ categories: ['Comunicazioni'], limit: 4 });
  assert.equal(many.text, 'Ecco i file (4).');
  assert.equal(many.end.label, 'Comunicazioni');

  const one = await reply({ selection: 'fixed', documentIds: ['policy'] });
  assert.equal(one.text, 'Ecco il file.');
  assert.deepEqual(one.end.files, [
    { documentId: 'policy', documentName: 'Policy mutui.pdf', documentDate: '2026-07-07' }
  ]);
});

test('a file with no date has none on the card; fifty files make a card of fifty', async () => {
  world.catalog = [...CATALOG, ...Array.from({ length: 60 }, (_, i) => entry(`x${i}`, `Extra ${i}.pdf`))];
  const { end } = await reply({ categories: ['Comunicazioni'], limit: 50 });
  assert.equal('documentDate' in end.files.at(-1), false);

  const fifty = await reply({ categories: [], limit: 50 });
  assert.equal(fifty.end.files.length, 50);
});

test('a Drive list shows a card of its folder’s newest files, with no model and no tokens', async () => {
  world.catalog = DRIVE_CATALOG;
  const { end, text, done } = await reply({
    name: 'Circolari',
    selection: 'drive',
    driveSourceId: 'src-a',
    drivePath: 'Direzione',
    includeSubfolders: false,
    limit: 2
  });
  assert.equal(end.reason, 'listing');
  assert.equal(end.label, 'Circolari');
  assert.deepEqual(end.files, [
    { documentId: 'd-1120', documentName: 'Direzione 20-11.pdf', documentDate: '2026-11-20' },
    { documentId: 'both', documentName: 'Doppio.pdf', documentDate: '2026-11-15' }
  ]);
  assert.equal(text, 'Ecco i file (2).');
  assert.equal(done.model, 'elenco');
  assert.deepEqual(done.usage, { input: 0, output: 0, thinking: 0 });

  // a folder that is gone shows the admin's message, not every file
  const gone = await reply({
    selection: 'drive',
    driveSourceId: 'src-removed',
    emptyMessage: 'Cartella non disponibile.'
  });
  assert.equal(gone.text, 'Cartella non disponibile.');
  assert.equal('files' in gone.end, false);
});

test('a list that matches nothing shows no card, only the admin’s message (or the default one)', async () => {
  world.catalog = CATALOG;
  const mine = await reply({
    categories: ['Mutuo'],
    nameContains: 'inesistente',
    emptyMessage: 'Niente per ora.'
  });
  assert.equal(mine.text, 'Niente per ora.');
  assert.equal(mine.end.outcome, 'done');
  assert.equal('files' in mine.end, false);
  assert.equal(mine.done.model, 'elenco');
  assert.equal(mine.done.error, undefined);

  const standard = await reply({ categories: ['Mutuo'], nameContains: 'inesistente' });
  assert.equal(standard.text, defaultEmptyMessage(list()));

  // a fixed list whose documents are all gone is empty too
  const gone = await reply({ selection: 'fixed', documentIds: ['cancellato'], emptyMessage: 'Sparito.' });
  assert.equal(gone.text, 'Sparito.');
});

test('if the documents cannot be read the reply says so and the turn is recorded as failed, never sent to the model', async () => {
  world.catalogError = Object.assign(new Error('permission-denied at https://firestore.example/x'), {
    code: 'permission-denied'
  });
  const originalError = console.error;
  console.error = () => {};
  const { text, done, end } = await reply({ categories: ['Comunicazioni'] }).finally(() => {
    console.error = originalError;
  });
  assert.equal(end.outcome, 'failed');
  assert.equal(text, DOCUMENT_LIST_ERROR_MESSAGE);
  assert.equal(done.error, true);
  assert.equal(done.model, 'elenco');
  assert.equal(done.command, 'Comunicazioni');
  // the technical reason is for admins, without addresses
  assert.ok(done.errorDetail.includes('permission-denied'));
  assert.ok(!done.errorDetail.includes('https://'));
});

// ── how the Storico names it ─────────────────────────────────────────────────

test('the Storico says "elenco di documenti", not "comando", and the two never read each other’s reply', () => {
  assert.equal(
    documentListReplyLabel({ model: 'elenco', command: 'Ultime comunicazioni' }),
    'elenco di documenti «Ultime comunicazioni», senza AI'
  );
  assert.equal(documentListReplyLabel({ model: 'elenco' }), 'elenco di documenti, senza AI');
  assert.equal(documentListReplyLabel({ model: 'comando', command: 'Erogato' }), null);
  assert.equal(documentListReplyLabel({ model: 'gemini-2.5-flash' }), null);
  assert.equal(documentListReplyLabel(undefined), null);
  assert.equal(commandReplyLabel({ model: 'elenco', command: 'Ultime comunicazioni' }), null);
  assert.equal(COMMAND_MODEL, 'comando');
  assert.notEqual(COMMAND_MODEL, DOCUMENT_LIST_MODEL);
});

// ── shortcuts that point to a list ───────────────────────────────────────────

test('a shortcut can point to a list as it points to a command: one list of targets, each with its kind', () => {
  const settings = {
    noAiCommands: [command({ connectionId: 'conn1', sql: 'SELECT 1' })],
    noAiDocumentLists: [
      list({ triggers: ['comunicazioni'] }),
      list({ id: 'list-off', name: 'Spento', enabled: false })
    ]
  };
  const targets = noAiTargets(settings);
  assert.deepEqual(
    targets.map(t => [t.id, t.kind]),
    [
      ['cmd-erogato', TARGET_KIND.command],
      ['list-comunic', TARGET_KIND.documents],
      ['list-off', TARGET_KIND.documents]
    ]
  );
  assert.deepEqual(noAiTargets({}), []);
  assert.deepEqual(noAiTargets(undefined), []);

  assert.equal(isTargetOn(targets[0]), true);
  assert.equal(isTargetOn(targets[1]), true);
  assert.equal(isTargetOn(targets[2]), false);
  assert.equal(targetLabel(targets[0]), 'Comando: Erogato');
  assert.equal(targetLabel(targets[1]), 'Elenco: Comunicazioni');

  // the shortcut shows the list's own word in the chat, and its name under the title
  const shortcut = { title: 'Ultime comunicazioni', prompt: 'comunicazioni', command: 'list-comunic' };
  assert.equal(shortcutText(shortcut, targets), 'comunicazioni');
  assert.equal(shortcutSummary(shortcut, targets), 'Elenco di documenti: Comunicazioni');
  assert.equal(shortcutSummary({ ...shortcut, command: 'cmd-erogato' }, targets), 'Comando: Erogato');
  // the list is deleted: the shortcut asks the model its saved question
  assert.equal(shortcutText(shortcut, []), 'comunicazioni');
  assert.equal(shortcutSummary({ ...shortcut, command: 'list-gone' }, targets), 'comunicazioni');
  // nothing loaded yet
  assert.equal(shortcutSummary(shortcut, null), 'Risposta senza AI');
});

test('every shortcut id the server accepts covers a list id', () => {
  // functions/src/shortcuts/personalShortcuts.js COMMAND_ID
  const accepted = /^[A-Za-z0-9_-]{1,64}$/;
  for (let i = 0; i < 50; i++) assert.match(newDocumentListId([]), accepted);
});

// ── the tile of a list on the welcome screen ─────────────────────────────────

const plainTile = extra => ({
  icon: 'question',
  title: 'Domanda',
  description: '',
  prompt: 'Ciao?',
  ...extra
});

test('the tiles that show a list are found by its id, each with its place among the tiles', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [
    plainTile(),
    plainTile({ title: 'Comunicazioni', command: 'list-comunic' }),
    plainTile({ title: 'Erogato', command: 'cmd-erogato' }),
    plainTile({ title: 'Ancora comunicazioni', command: 'list-comunic' })
  ];
  assert.deepEqual(
    tilesPointingTo(mine, shortcuts).map(({ index, shortcut }) => [index, shortcut.title]),
    [
      [1, 'Comunicazioni'],
      [3, 'Ancora comunicazioni']
    ]
  );
  assert.deepEqual(tilesPointingTo(list({ id: 'list-other' }), shortcuts), []);
  // nothing to look at: no tiles, no list, a tile that is not an object
  assert.deepEqual(tilesPointingTo(mine, []), []);
  assert.deepEqual(tilesPointingTo(mine, undefined), []);
  assert.deepEqual(tilesPointingTo(undefined, shortcuts), []);
  assert.deepEqual(tilesPointingTo(mine, [null, 'x']), []);
});

test('the tile made for a list: its name as the title, its first word as the question, its id as the command, for everyone', () => {
  const tile = newTileForList(list({ triggers: ['  ', 'comunicazioni', 'novità'] }), [plainTile()]);
  assert.deepEqual(tile, {
    icon: 'documents',
    title: 'Comunicazioni',
    description: DEFAULT_TILE_DESCRIPTION,
    prompt: 'comunicazioni',
    command: 'list-comunic'
  });
  // for everyone: no `uids`
  assert.equal('uids' in tile, false);
  // a list with no word asks with its name; the title is the name
  const noWords = newTileForList(list({ name: 'Ultime comunicazioni' }), []);
  assert.equal(noWords.title, 'Ultime comunicazioni');
  assert.equal(noWords.prompt, 'Ultime comunicazioni');
  // the admin is still typing the name: the tile still has a title and a question
  const blank = newTileForList({ id: 'list-new', name: '   ', triggers: [] }, []);
  assert.equal(blank.title, 'Elenco di documenti');
  assert.equal(blank.prompt, 'Elenco di documenti');
  // the lengths a shortcut keeps (the server's own, for a personal one)
  const long = newTileForList(list({ name: 'x'.repeat(80) }), []);
  assert.equal(long.title.length, TILE_LIMITS.title);
  assert.ok(DEFAULT_TILE_DESCRIPTION.length <= TILE_LIMITS.description);
  assert.ok(long.prompt.length <= TILE_LIMITS.prompt);
  // the tiles are never changed
  const tiles = [plainTile()];
  newTileForList(list(), tiles);
  assert.deepEqual(tiles, [plainTile()]);
});

test('a list that already has a tile gets no second one, and one with no id gets none at all', () => {
  const mine = list();
  assert.equal(newTileForList(mine, [plainTile({ command: 'list-comunic' })]), null);
  // a tile for another list or a command does not count
  assert.ok(newTileForList(mine, [plainTile({ command: 'list-other' }), plainTile({ command: 'cmd-x' })]));
  assert.equal(newTileForList(undefined, []), null);
  assert.equal(newTileForList({ name: 'Senza id' }, []), null);
  // no tiles at all (settings without the field)
  assert.ok(newTileForList(mine, undefined));
});

test('the tile made for a list runs it (whatever the text), writes its word, and survives the list being switched off or deleted', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const tile = newTileForList(mine, []);
  const targets = noAiTargets({ noAiDocumentLists: [mine] });
  // tapped: the chat gets the word and the id, and shows the list without the model
  assert.equal(shortcutText(tile, targets), 'comunicazioni');
  assert.equal(documentListFor(shortcutText(tile, targets), [mine], tile.command)?.id, mine.id);
  // the server accepts the id the tile carries
  assert.match(tile.command, /^[A-Za-z0-9_-]{1,64}$/);
  // the list is off, or gone: the tile asks the model its word, as any shortcut would
  const off = { ...mine, enabled: false };
  assert.equal(documentListFor(tile.prompt, [off], tile.command), null);
  assert.equal(shortcutText(tile, noAiTargets({ noAiDocumentLists: [off] })), 'comunicazioni');
  assert.equal(shortcutText(tile, []), 'comunicazioni');
  // a list with no word: the title is what the model would get (here the same as the question)
  const bare = list({ name: 'Ultime comunicazioni' });
  const bareTile = newTileForList(bare, []);
  assert.equal(shortcutText(bareTile, noAiTargets({ noAiDocumentLists: [bare] })), 'Ultime comunicazioni');
  assert.equal(shortcutText(bareTile, []), 'Ultime comunicazioni');
});

test('deleting a list with its tiles leaves the other tiles as they were, in order', () => {
  const mine = list();
  const keep = [plainTile({ title: 'A' }), plainTile({ title: 'B', command: 'cmd-erogato' })];
  const shortcuts = [
    keep[0],
    plainTile({ command: 'list-comunic' }),
    keep[1],
    plainTile({ command: 'list-comunic' })
  ];
  assert.deepEqual(withoutTilesPointingTo(mine, shortcuts), keep);
  // nothing points to it: the same tiles; the argument is not touched
  assert.deepEqual(withoutTilesPointingTo(mine, keep), keep);
  assert.equal(shortcuts.length, 4);
  assert.deepEqual(withoutTilesPointingTo(mine, undefined), []);
});

// ── linking a list to a tile from the list's own editor ─────────────────────

const erogato = { id: 'cmd-erogato', name: 'Erogato', kind: TARGET_KIND.command, enabled: true };
const otherList = { id: 'list-other', name: 'Modulistica', kind: TARGET_KIND.documents, enabled: true };

test('every tile is a choice for the list, and says what it does now when choosing it would replace that', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [
    plainTile({ title: 'Domanda' }),
    plainTile({ title: 'Comunicazioni', command: 'list-comunic' }),
    plainTile({ title: 'Erogato', command: 'cmd-erogato' }),
    plainTile({ title: 'Moduli', command: 'list-other' }),
    plainTile({ title: 'Vecchio', command: 'cmd-gone' }),
    plainTile({ title: '   ' })
  ];
  const options = tileOptions(mine, shortcuts, [erogato, otherList]);
  assert.deepEqual(
    options.map(({ index, label }) => [index, label]),
    [
      [0, '«Domanda» (ora: domanda al modello)'],
      [1, '«Comunicazioni»'],
      [2, '«Erogato» (ora: comando Erogato)'],
      [3, '«Moduli» (ora: elenco Modulistica)'],
      [4, '«Vecchio» (ora: comando o elenco eliminato)'],
      [5, '«senza titolo» (ora: domanda al modello)']
    ]
  );
  assert.deepEqual(
    options.map(option => option.now),
    ['question', 'here', 'command', 'documents', 'gone', 'question']
  );
  // the commands and the lists are not known yet: what the tile runs is only "without AI"
  assert.equal(tileOptions(mine, shortcuts, null)[2].label, '«Erogato» (ora: senza AI)');
  // a tile that is not an object is no choice, and the others keep their places
  assert.deepEqual(
    tileOptions(mine, [null, plainTile({ title: 'B' }), 'x'], []).map(option => option.index),
    [1]
  );
  assert.deepEqual(tileOptions(mine, undefined, []), []);
});

test('choosing a tile for a list says what it takes away from the tile, and nothing when it loses nothing', () => {
  const mine = list();
  const shortcuts = [
    plainTile({ title: 'Domanda' }),
    plainTile({ title: 'Comunicazioni', command: 'list-comunic' }),
    plainTile({ title: 'Erogato', command: 'cmd-erogato' }),
    plainTile({ title: 'Moduli', command: 'list-other' }),
    plainTile({ title: 'Vecchio', command: 'cmd-gone' })
  ];
  const [question, here, command, documents, gone] = tileOptions(mine, shortcuts, [erogato, otherList]);
  assert.equal(replacedNote(question), '');
  assert.equal(replacedNote(here), '');
  assert.equal(replacedNote(undefined), '');
  assert.equal(
    replacedNote(command),
    'Il riquadro «Erogato» non esegue più il comando «Erogato»: ora mostra questo elenco.'
  );
  assert.equal(
    replacedNote(documents),
    'Il riquadro «Moduli» non mostra più l’elenco «Modulistica»: ora mostra questo.'
  );
  assert.match(replacedNote(gone), /«Vecchio» puntava a un comando o elenco eliminato/);
  // not known yet what it ran: nothing to say
  assert.equal(replacedNote(tileOptions(mine, shortcuts, null)[2]), '');
});

test('a tile chosen for a list runs it, keeps its question for later, and replaces what it ran', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [plainTile({ title: 'A' }), plainTile({ title: 'Erogato', command: 'cmd-erogato' })];
  const linked = linkTileToList(mine, shortcuts, 0);
  assert.deepEqual(linked[0], plainTile({ title: 'A', command: 'list-comunic' }));
  assert.equal(linked[1], shortcuts[1]);
  assert.deepEqual(
    tilesPointingTo(mine, linked).map(({ index }) => index),
    [0]
  );
  // a tile that ran a command: the list takes its place, the question is still there
  const replaced = linkTileToList(mine, shortcuts, 1);
  assert.equal(replaced[1].command, 'list-comunic');
  assert.equal(replaced[1].prompt, 'Ciao?');
  assert.equal(replaced[0], shortcuts[0]);
  // the tiles it was given are never changed
  assert.equal(shortcuts[1].command, 'cmd-erogato');
  assert.equal(shortcuts[0].command, undefined);
  // the chat now runs the list from it
  const targets = noAiTargets({ noAiDocumentLists: [mine] });
  assert.equal(shortcutText(linked[0], targets), 'comunicazioni');
});

test('one tile is the tile of a list: choosing another takes the list away from the ones that had it', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [
    plainTile({ title: 'A', command: 'list-comunic' }),
    plainTile({ title: 'B' }),
    plainTile({ title: 'C', prompt: '', command: 'list-comunic' })
  ];
  const moved = linkTileToList(mine, shortcuts, 1);
  assert.deepEqual(
    tilesPointingTo(mine, moved).map(({ index }) => index),
    [1]
  );
  // the tiles it left ask the model their question again; one that had none asks for the list's word
  assert.deepEqual(moved[0], plainTile({ title: 'A', command: '' }));
  assert.deepEqual(moved[2], plainTile({ title: 'C', command: '', prompt: 'comunicazioni' }));
  // choosing the one it has already (among several): the others go, it stays
  const kept = linkTileToList(mine, shortcuts, 2);
  assert.deepEqual(
    tilesPointingTo(mine, kept).map(({ index }) => index),
    [2]
  );
  assert.equal(kept[2].prompt, '');
  // not a tile, or not a list: nothing changes
  assert.deepEqual(linkTileToList(mine, shortcuts, 7), shortcuts);
  assert.deepEqual(linkTileToList(mine, [null, plainTile()], 0), [null, plainTile()]);
  assert.deepEqual(linkTileToList({ name: 'Senza id' }, shortcuts, 1), shortcuts);
  assert.deepEqual(linkTileToList(mine, undefined, 0), []);
  assert.equal(shortcuts[0].command, 'list-comunic');
});

test('"Nessuno" sends every tile of the list back to its question, and none is left empty', () => {
  const mine = list({ triggers: ['  ', 'comunicazioni'] });
  const keep = plainTile({ title: 'Erogato', command: 'cmd-erogato' });
  const shortcuts = [
    plainTile({ title: 'A', prompt: 'Cosa c’è di nuovo?', command: 'list-comunic', uids: ['u1'] }),
    keep,
    plainTile({ title: 'B', prompt: '', command: 'list-comunic' }),
    plainTile({ title: 'C', prompt: 'list-comunic', command: 'list-comunic' }),
    plainTile({ title: 'D', prompt: '   ', command: 'list-comunic' })
  ];
  const freed = unlinkTilesFromList(mine, shortcuts);
  assert.deepEqual(tilesPointingTo(mine, freed), []);
  // its own question comes back, the rest of the tile is as it was
  assert.deepEqual(freed[0], {
    ...plainTile({ title: 'A', prompt: 'Cosa c’è di nuovo?', uids: ['u1'] }),
    command: ''
  });
  assert.equal(freed[1], keep);
  // a tile with no question (or only the id in its place) gets the list's first word
  assert.equal(freed[2].prompt, 'comunicazioni');
  assert.equal(freed[3].prompt, 'comunicazioni');
  assert.equal(freed[4].prompt, 'comunicazioni');
  // a list with no word: its name; and it is cut to what a shortcut keeps
  const named = list({ name: 'Ultime comunicazioni' });
  const bare = [plainTile({ prompt: '', command: 'list-comunic' })];
  assert.equal(unlinkTilesFromList(named, bare)[0].prompt, 'Ultime comunicazioni');
  assert.ok(unlinkTilesFromList(list({ name: 'x'.repeat(80) }), bare)[0].prompt.length <= TILE_LIMITS.prompt);
  // the tiles keep their places, and the ones it was given are never changed
  assert.equal(freed.length, shortcuts.length);
  assert.equal(shortcuts[0].command, 'list-comunic');
  assert.deepEqual(unlinkTilesFromList(mine, undefined), []);
  assert.deepEqual(unlinkTilesFromList(undefined, shortcuts), shortcuts);
  // with the tile asking the model again, the chat shows the question it had
  assert.equal(shortcutText(freed[0], noAiTargets({ noAiDocumentLists: [mine] })), 'Cosa c’è di nuovo?');
});

test('linking a tile and unlinking it again gives the tile back as it was', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [plainTile({ title: 'A', prompt: 'Cosa c’è di nuovo?' })];
  const back = unlinkTilesFromList(mine, linkTileToList(mine, shortcuts, 0));
  assert.deepEqual(back, [{ ...shortcuts[0], command: '' }]);
  assert.equal(shortcutText(back[0], noAiTargets({ noAiDocumentLists: [mine] })), 'Cosa c’è di nuovo?');
});

test('"Nuovo riquadro" adds the list tile at the end, and takes the list away from the tiles that had it', () => {
  const mine = list({ triggers: ['comunicazioni'] });
  const shortcuts = [plainTile({ title: 'A' }), plainTile({ title: 'B', command: 'list-comunic' })];
  const next = linkNewTileToList(mine, shortcuts);
  assert.equal(next.length, 3);
  assert.deepEqual(next[2], newTileForList(mine, []));
  assert.deepEqual(next[1], plainTile({ title: 'B', command: '' }));
  assert.deepEqual(
    tilesPointingTo(mine, next).map(({ index }) => index),
    [2]
  );
  // nothing had it: the tiles are as they were, with the new one after them
  assert.deepEqual(linkNewTileToList(mine, [plainTile()]).slice(0, 1), [plainTile()]);
  assert.deepEqual(linkNewTileToList(mine, undefined), [newTileForList(mine, [])]);
  assert.deepEqual(linkNewTileToList({ name: 'Senza id' }, shortcuts), shortcuts);
  assert.equal(shortcuts.length, 2);
  assert.equal(shortcuts[1].command, 'list-comunic');
});
