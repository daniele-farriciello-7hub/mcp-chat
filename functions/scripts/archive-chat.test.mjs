/**
 * Tests what the chat does with the two kinds of document: the system prompt carries the studied documents
 * and only counts the archive ones, `read_document` refuses an archive file, `search_archive` answers
 * the model with files it can hand over, and `share_file` / `offer_files` take archive ids. The browser code
 * is loaded as it is (support/src-alias.mjs); Firebase, which the tools reach for, is mocked. Run: npm test.
 */
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { registerSrcAlias } from './support/src-alias.mjs';

registerSrcAlias();
const src = file => new URL(`../../src/${file}`, import.meta.url).href;

// ── Firebase, replaced ───────────────────────────────────────────────────────

const world = { readCalls: [], stored: {}, urls: {} };
const reset = () => Object.assign(world, { readCalls: [], stored: {}, urls: {} });

mock.module(src('features/documents/chatCatalog.js'), {
  namedExports: {
    // as the real one: an archive document is never handed over, whatever the cached catalog says
    getDocumentForReading: async id => {
      world.readCalls.push(id);
      const stored = world.stored[id];
      if (!stored) return null;
      if (stored.mode === 'archive') return { id, name: stored.name, archiveOnly: true };
      return { id, name: stored.name, mimeType: 'application/pdf', fileUri: `gs://bucket/${id}` };
    }
  }
});
mock.module(src('features/documents/documentStore.js'), {
  namedExports: { getDocumentUrlById: async id => world.urls[id] ?? null }
});

const { buildSystemInstruction } = await import(src('features/chat/systemPrompt.js'));
const { runReadDocumentCall } = await import(src('features/chat/tools/readDocument.js'));
const { SEARCH_ARCHIVE_TOOL_NAME, runSearchArchiveCall, searchArchiveTool } = await import(
  src('features/chat/tools/searchArchive.js')
);
const { runShareFileCall } = await import(src('features/chat/tools/shareFile.js'));
const { OFFER_FILES_REPLACE_KEY, offerFilesTool, runOfferFilesCall } = await import(
  src('features/chat/tools/offerFiles.js')
);
const { DEFAULT_LISTING_FILES, MAX_LISTING_FILES } = await import(src('features/documents/listingLimits.js'));
const { DEFAULT_SETTINGS } = await import(src('features/settings/defaultSettings.js'));
const { runToolCalls } = await import(src('features/chat/tools/runToolCalls.js'));
const { ARCHIVE_ONLY_REFUSAL } = await import(src('features/documents/archiveMode.js'));

beforeEach(reset);

const LIST = ['Mutuo', 'Cessione del quinto', 'Modulistica'];

const entry = (id, name, extra = {}) => ({
  id,
  name,
  mimeType: 'application/pdf',
  description: '',
  summary: `Riassunto di ${name}.`,
  banks: [],
  products: [],
  topics: [],
  keywords: [],
  categories: [],
  mode: 'studied',
  ...extra
});

const POLICY = entry('policy-1', 'Policy Banca Rossa.pdf', {
  banks: ['Banca Rossa'],
  categories: ['Mutuo'],
  keywords: ['LTV']
});
const PRIVACY = entry('privacy-1', 'Modulo privacy mutuo.pdf', {
  mode: 'archive',
  summary: 'Modulo privacy per richiesta mutuo, da far firmare al cliente.',
  keywords: ['privacy'],
  categories: ['Mutuo', 'Modulistica']
});
const DELEGA = entry('delega-1', 'Delega di pagamento.pdf', {
  mode: 'archive',
  summary: 'Delega per la cessione del quinto.',
  categories: ['Cessione del quinto', 'Modulistica']
});

const prompt = (catalog, extra = {}) =>
  buildSystemInstruction({
    instructions: 'ISTRUZIONI',
    catalog,
    documentSelection: 'SELEZIONE',
    documentCategories: LIST,
    clarificationFrequency: 'when_needed',
    ...extra
  });

// ── the system prompt ────────────────────────────────────────────────────────

test('the catalog of the prompt holds the studied documents and leaves the archive ones out', () => {
  const text = prompt([POLICY, PRIVACY, DELEGA]);
  assert.ok(text.includes('[id: policy-1] Policy Banca Rossa.pdf'));
  assert.ok(text.includes('Archivio documentale: 1 documenti indicizzati.'));
  // nothing of an archive file: not its id, name, summary or keywords
  for (const hidden of [
    'privacy-1',
    'delega-1',
    'Modulo privacy mutuo',
    'Delega di pagamento',
    'far firmare',
    'cessione del quinto.'
  ]) {
    assert.ok(!text.includes(hidden), hidden);
  }
});

test('a studied document’s line carries its categories', () => {
  const line = prompt([POLICY])
    .split('\n')
    .find(l => l.startsWith('- [id: policy-1]'));
  assert.ok(line.includes('Istituti: Banca Rossa.'));
  assert.ok(line.includes('Categorie: Mutuo.'));
  assert.ok(line.indexOf('Categorie:') > line.indexOf('Istituti:'));
  // none, no sentence about it
  const bare = prompt([{ ...POLICY, categories: [] }])
    .split('\n')
    .find(l => l.startsWith('- [id: policy-1]'));
  assert.ok(!bare.includes('Categorie'));
});

test('the archive is one line with the count and how to search it, then the rules', () => {
  const text = prompt([POLICY, PRIVACY, DELEGA]);
  const line = text.split('\n').find(l => l.startsWith('File di solo archivio:'));
  assert.ok(line.includes(': 2 '));
  assert.ok(line.includes('search_archive'));
  assert.ok(line.includes('categorie: Mutuo, Cessione del quinto, Modulistica.'));
  // the rule that keeps the model from answering about their content
  assert.ok(text.includes('Non rispondere mai a domande sul loro contenuto'));
  assert.ok(text.includes('è disponibile per il download'));
  assert.ok(text.includes('che moduli ci sono per il mutuo?'));
  assert.ok(text.includes('offer_files'));
  // browsing a category is a listing, shown by search_archive itself with a title: never a "did you mean?", and
  // not a second call to offer_files that a light model forgets
  assert.ok(text.includes('passa a search_archive anche list_title'));
  assert.ok(text.includes('tu non chiami offer_files'));
  assert.ok(!text.includes('offer_files e reason "listing"'));
  // a choice (several candidates) is still one card per reply: a second call would only replace the first
  assert.ok(text.includes('offer_files al massimo una volta per risposta'));
});

test('without archive files the prompt has no archive block, but the rules for listing files are there', () => {
  const text = prompt([POLICY]);
  // nothing about files that are only archived
  assert.ok(!text.includes('solo archivio'));
  assert.ok(!text.includes('File di solo archivio'));
  assert.ok(!text.includes('Regole per i file di solo archivio'));
  // and the same as before for the rest
  assert.ok(text.includes('SELEZIONE'));
  assert.ok(text.includes('Archivio documentale: 1 documenti indicizzati.'));
  // a listing ("le ultime 20 comunicazioni") is built with search_archive, studied documents included
  assert.ok(text.includes('Regole per gli elenchi di file'));
  assert.ok(text.includes('search_archive'));
  assert.ok(text.includes('sort "recent"'));
});

test('the rules for lists say how many files to show: 6 unless a number is asked for, 50 at most', () => {
  assert.equal(DEFAULT_LISTING_FILES, 6);
  assert.equal(MAX_LISTING_FILES, 50);
  assert.equal(DEFAULT_SETTINGS.listingDefaultFiles, DEFAULT_LISTING_FILES);
  // the default wording does not carry the number itself: the setting does, and the two must not disagree
  assert.ok(!DEFAULT_SETTINGS.listingInstructions.includes('6'));
  for (const catalog of [[POLICY], [PRIVACY], [POLICY, PRIVACY, DELEGA]]) {
    // the settings of a fresh install: the default number and the default wording
    const text = prompt(catalog, {
      listingDefaultFiles: DEFAULT_SETTINGS.listingDefaultFiles,
      listingInstructions: DEFAULT_SETTINGS.listingInstructions
    });
    const rules = text.slice(text.indexOf('Regole per gli elenchi di file'));
    // the fixed part: the tool, one call with a title, the default number, the cap
    assert.ok(rules.includes('limit con quanti file mostrare, e list_title'));
    assert.ok(rules.includes('con una sola chiamata'));
    assert.ok(rules.includes("nell'ordine in cui li ha trovati"));
    assert.ok(rules.includes('tu non chiami offer_files'));
    assert.ok(rules.includes('Il numero predefinito di file di un elenco è 6'));
    assert.ok(rules.includes('passa limit 6'));
    assert.ok(rules.includes('Non superare mai 50'));
    assert.ok(rules.includes('non elencare i file nel testo'));
    assert.ok(rules.includes('mode "archive" si consegnano soltanto'));
    // the default wording, which is what the rules used to say: where a bigger number comes from, who wins, what to write
    assert.ok(rules.includes('Come presentare gli elenchi di file:'));
    assert.ok(rules.includes('"le ultime 20 comunicazioni"'));
    assert.ok(rules.includes("le istruzioni dell'amministratore dicono quanti file mostrare"));
    assert.ok(rules.includes('"per le comunicazioni mostra le ultime 15"'));
    assert.ok(rules.includes('usa quel numero come limit, fino a 50'));
    assert.ok(rules.includes("vale quello dell'operatore"));
    assert.ok(rules.includes('al massimo una riga breve'));
    assert.ok(rules.includes("di' quanti sono in tutto"));
    assert.ok(rules.includes('chiedere un numero maggiore (fino a 50)'));
    assert.ok(rules.includes('restringere'));
    // the wording follows the fixed rules, not the other way round
    assert.ok(rules.indexOf('Come presentare gli elenchi di file:') > rules.indexOf('Non superare mai 50'));
  }
  // settings that were never saved (the fields are missing) are the same as the defaults
  const missing = prompt([POLICY, PRIVACY, DELEGA]);
  const saved = prompt([POLICY, PRIVACY, DELEGA], {
    listingDefaultFiles: 6,
    listingInstructions: DEFAULT_SETTINGS.listingInstructions
  });
  assert.equal(missing, saved);
  // no 6 is left over elsewhere as a hard limit: the candidates of a choice are "di norma" 6, a bigger listing is allowed
  const text = prompt([POLICY, PRIVACY, DELEGA]);
  assert.ok(text.includes('almeno 2 e di norma al massimo 6'));
  assert.ok(!text.includes('offer_files ne mostra al massimo 6'));
});

test('the admin’s wording and number for lists reach the prompt, after the fixed rules that stay', () => {
  const text = prompt([POLICY, PRIVACY, DELEGA], {
    listingDefaultFiles: 12,
    listingInstructions: '  Mostra sempre il totale in grassetto e chiedi se serve altro.  '
  });
  const rules = text.slice(text.indexOf('Regole per gli elenchi di file'));
  // the admin's text, trimmed, in place of the default wording
  assert.ok(
    rules.includes(
      'Come presentare gli elenchi di file:\nMostra sempre il totale in grassetto e chiedi se serve altro.\n'
    )
  );
  assert.ok(!rules.includes("vale quello dell'operatore"));
  assert.ok(!rules.includes('al massimo una riga breve'));
  // the number is the admin's, everywhere the prompt speaks of the usual size of a list
  assert.ok(rules.includes('Il numero predefinito di file di un elenco è 12'));
  assert.ok(rules.includes('passa limit 12'));
  assert.ok(text.includes('almeno 2 e di norma al massimo 12'));
  assert.ok(text.includes('(fino a 12), proponi quelli con offer_files'));
  assert.ok(text.includes('di norma fino a 12, fino a 50 solo se'));
  assert.ok(!text.includes('limit 6'));
  assert.ok(!text.includes('al massimo 6'));
  // whatever the admin wrote, the contract with the tool and the cap are still there
  for (const fixed of [
    'Chiama search_archive',
    "list_title con il titolo dell'elenco",
    'tu non chiami offer_files',
    'Non superare mai 50',
    'mode "archive" si consegnano soltanto'
  ]) {
    assert.ok(rules.includes(fixed), fixed);
  }
});

test('an empty (or blank) text for lists is the default one, and a number that is no number is the factory six', () => {
  const reference = prompt([POLICY, PRIVACY, DELEGA], {
    listingDefaultFiles: 6,
    listingInstructions: DEFAULT_SETTINGS.listingInstructions
  });
  for (const listingInstructions of ['', '   \n ', undefined, null]) {
    assert.equal(prompt([POLICY, PRIVACY, DELEGA], { listingInstructions }), reference);
  }
  for (const listingDefaultFiles of [0, -4, 'molti', null, NaN]) {
    assert.equal(
      prompt([POLICY, PRIVACY, DELEGA], { listingDefaultFiles }),
      reference,
      String(listingDefaultFiles)
    );
  }
  // the cap is the code's: a number above it is 50, not more
  const capped = prompt([POLICY], { listingDefaultFiles: 500 });
  assert.ok(capped.includes('Il numero predefinito di file di un elenco è 50'));
  assert.ok(!capped.includes('500'));
});

test('the lists have their rules even with no studied document, and with the admin’s wording', () => {
  const text = prompt([PRIVACY], { listingDefaultFiles: 3, listingInstructions: 'Scrivi solo "Ecco".' });
  assert.ok(text.includes('passa limit 3'));
  assert.ok(text.includes('Come presentare gli elenchi di file:\nScrivi solo "Ecco".'));
  // an empty archive has no rules for lists: there is nothing to list
  assert.ok(!prompt([], { listingInstructions: 'x' }).includes('Come presentare gli elenchi'));
});

test('a catalog of archive files only has no list to study, but the rules to hand them over', () => {
  const text = prompt([PRIVACY]);
  assert.ok(text.includes('nessun documento da consultare per rispondere'));
  assert.ok(!text.includes('SELEZIONE'));
  assert.ok(!text.includes('[id:'));
  assert.ok(text.includes('File di solo archivio: 1'));
  assert.ok(text.includes("Se l'operatore chiede di avere, vedere o scaricare un file"));
  // an empty archive is still the old sentence
  assert.ok(prompt([]).includes("per ora non c'e' ancora nessun documento indicizzato"));
});

// ── read_document ────────────────────────────────────────────────────────────

const activity = () => {
  const events = [];
  return {
    events,
    onActivityStart: (id, payload) => events.push(['start', id, payload]),
    onActivityEnd: (id, payload) => events.push(['end', id, payload])
  };
};

test('read_document refuses an archive file and says what to do instead', async () => {
  world.stored = { 'privacy-1': { name: PRIVACY.name, mode: 'archive' } };
  const a = activity();
  const result = await runReadDocumentCall(
    { args: { id: 'privacy-1' } },
    { catalog: [PRIVACY], round: 0, index: 0, ...a }
  );
  assert.equal(result.response.error, ARCHIVE_ONLY_REFUSAL);
  assert.ok(result.response.error.includes('archive-only'));
  assert.ok(result.response.error.includes('available for download'));
  assert.equal(result.parts, undefined, 'no file goes to the model');
  assert.deepEqual(world.readCalls, [], 'the catalog already said archive: the file is not even looked up');
  assert.equal(a.events.at(-1)[2].outcome, 'failed');
});

test('read_document also refuses a file that became archive-only after the catalog was cached', async () => {
  // the cached catalog still says studied; the document itself says archive
  world.stored = { 'policy-1': { name: POLICY.name, mode: 'archive' } };
  const result = await runReadDocumentCall(
    { args: { id: 'policy-1' } },
    { catalog: [POLICY], round: 0, index: 0, ...activity() }
  );
  assert.equal(result.response.error, ARCHIVE_ONLY_REFUSAL);
  assert.equal(result.parts, undefined);
  assert.deepEqual(world.readCalls, ['policy-1']);
});

test('read_document still opens a studied document', async () => {
  world.stored = { 'policy-1': { name: POLICY.name, mode: 'studied' } };
  const result = await runReadDocumentCall(
    { args: { id: 'policy-1' } },
    { catalog: [POLICY], round: 0, index: 0, ...activity() }
  );
  assert.equal(result.response.ok, true);
  assert.deepEqual(result.parts, [
    { fileData: { mimeType: 'application/pdf', fileUri: 'gs://bucket/policy-1' } }
  ]);
  // an id that is nowhere is still "not found", not "archive only"
  const missing = await runReadDocumentCall(
    { args: { id: 'nope' } },
    { catalog: [POLICY], round: 0, index: 1, ...activity() }
  );
  assert.equal(missing.response.error, 'document not found');
});

test('the dispatcher turns the refusal into the functionResponse the model waits for', async () => {
  const [reply] = await runToolCalls([{ id: 'c1', name: 'read_document', args: { id: 'privacy-1' } }], {
    catalog: [PRIVACY],
    round: 0,
    ...activity()
  });
  assert.equal(reply.functionResponse.name, 'read_document');
  assert.equal(reply.functionResponse.response.error, ARCHIVE_ONLY_REFUSAL);
});

// ── search_archive ───────────────────────────────────────────────────────────

const search = async (args, catalog = [POLICY, PRIVACY, DELEGA]) => {
  const a = activity();
  const result = await runSearchArchiveCall(
    { args },
    { catalog, categories: LIST, round: 0, index: 0, ...a }
  );
  return { ...result, events: a.events };
};

test('search_archive finds archive files and says so in plain Italian', async () => {
  const { response, events } = await search({ query: 'modulo privacy' });
  assert.equal(response.ok, true);
  // best first: the form about privacy, then the other one that is only a "modulistica" (a near match)
  assert.deepEqual(
    response.files.map(f => f.id),
    ['privacy-1', 'delega-1']
  );
  assert.deepEqual(response.files[0], {
    id: 'privacy-1',
    name: 'Modulo privacy mutuo.pdf',
    description: 'Modulo privacy per richiesta mutuo, da far firmare al cliente.',
    categories: ['Mutuo', 'Modulistica'],
    mode: 'archive'
  });
  assert.equal(events[0][2].label, "Cerco nell'archivio");
  assert.equal(events[0][2].kind, 'archive');
  assert.equal(events.at(-1)[2].label, '2 file trovati');
  assert.equal(events.at(-1)[2].outcome, 'done');

  const one = await search({ query: 'privacy' });
  assert.equal(one.events.at(-1)[2].label, '1 file trovato');
});

test('search_archive also finds studied documents, and says which are which', async () => {
  const { response } = await search({ query: 'policy banca rossa' });
  assert.deepEqual(
    response.files.map(f => [f.id, f.mode]),
    [['policy-1', 'studied']]
  );
  assert.equal(response.total, 1);
});

test('search_archive lists a category: "che moduli ci sono per il mutuo?"', async () => {
  const { response, events } = await search({ query: '', category: 'Modulistica' });
  assert.deepEqual(response.files.map(f => f.id).sort(), ['delega-1', 'privacy-1']);
  assert.equal(events.at(-1)[2].label, '2 file trovati');
  const mutuo = await search({ query: 'moduli', category: 'mutuo' });
  assert.deepEqual(
    mutuo.response.files.map(f => f.id),
    ['privacy-1']
  );
});

test('search_archive with nothing found, an unknown category or no request answers usefully', async () => {
  const none = await search({ query: 'carburante' });
  assert.equal(none.response.ok, true);
  assert.equal(none.response.total, 0);
  assert.ok(none.response.note.includes('do not invent an id'));
  assert.equal(none.events.at(-1)[2].label, 'Nessun file trovato');
  assert.equal(none.events.at(-1)[2].outcome, 'done');

  const unknown = await search({ query: 'privacy', category: 'Assicurazioni' });
  assert.ok(unknown.response.error.includes('unknown category'));
  assert.deepEqual(unknown.response.categories, LIST);
  assert.equal(unknown.events.at(-1)[2].outcome, 'failed');

  const empty = await search({});
  assert.ok(empty.response.error);
  assert.equal(empty.events.at(-1)[2].outcome, 'failed');
});

test('search_archive says how many more there are past the ten it returns', async () => {
  const many = Array.from({ length: 14 }, (_, i) => entry(`m${i}`, `Modulo ${i}.pdf`, { mode: 'archive' }));
  const { response, events } = await search({ query: 'modulo' }, many);
  assert.equal(response.shown, 10);
  assert.equal(response.total, 14);
  assert.ok(response.note.startsWith('4 more files match'));
  assert.equal(events.at(-1)[2].label, '14 file trovati');
});

test('the tool the model sees offers the list of categories as the values of `category`', () => {
  const [declaration] = searchArchiveTool(LIST).functionDeclarations;
  assert.equal(declaration.name, SEARCH_ARCHIVE_TOOL_NAME);
  assert.equal(declaration.name, 'search_archive');
  assert.deepEqual(declaration.parameters.properties.category.enum, LIST);
  assert.deepEqual(declaration.parameters.required, ['query']);
  // the hint that makes a category listing show download buttons: one call, with a title
  assert.ok(declaration.description.includes('che moduli ci sono per il mutuo?'));
  assert.ok(declaration.description.includes('list_title'));
  assert.ok(declaration.description.includes('tu non chiami offer_files'));
  assert.ok(!declaration.description.includes('reason "listing"'));
  // no list, no enum (an empty enum is not valid)
  assert.ok(!('enum' in searchArchiveTool([]).functionDeclarations[0].parameters.properties.category));
});

test('the dispatcher knows search_archive', async () => {
  const [reply] = await runToolCalls([{ id: 'c1', name: 'search_archive', args: { query: 'delega' } }], {
    catalog: [DELEGA],
    categories: LIST,
    round: 0,
    ...activity()
  });
  assert.equal(reply.functionResponse.name, 'search_archive');
  assert.deepEqual(
    reply.functionResponse.response.files.map(f => f.id),
    ['delega-1']
  );
});

// ── delivering archive files ─────────────────────────────────────────────────

test('share_file hands over an archive file, and still refuses an id nobody has', async () => {
  world.urls = { 'privacy-1': 'https://example.test/privacy.pdf' };
  const a = activity();
  const done = await runShareFileCall(
    { args: { id: 'privacy-1' } },
    { catalog: [POLICY, PRIVACY], round: 0, index: 0, ...a }
  );
  assert.equal(done.response.ok, true);
  assert.equal(a.events.at(-1)[2].documentId, 'privacy-1');
  assert.equal(a.events.at(-1)[2].outcome, 'done');

  const invented = await runShareFileCall(
    { args: { id: 'made-up' } },
    { catalog: [POLICY, PRIVACY], round: 0, index: 1, ...activity() }
  );
  assert.ok(invented.response.error);
});

test('offer_files shows archive files to pick from, with no round trip through the model', async () => {
  const a = activity();
  const result = await runOfferFilesCall(
    { args: { question: 'Quale modulo?', ids: ['privacy-1', 'delega-1', 'invented'], reason: 'ambiguous' } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 0, index: 0, ...a }
  );
  assert.equal(result.response.ok, true);
  assert.ok(result.response.ignored, 'the invented id is dropped and the model is told');
  const end = a.events.at(-1)[2];
  assert.deepEqual(
    end.files.map(f => f.documentId),
    ['privacy-1', 'delega-1']
  );
  assert.equal(end.reason, 'ambiguous');
  assert.equal(end.label, 'Quale modulo?');
});

test('a listing keeps its own reason and its title, with one file or several', async () => {
  const several = activity();
  const result = await runOfferFilesCall(
    { args: { question: 'Moduli per il mutuo', ids: ['privacy-1', 'delega-1'], reason: 'listing' } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 0, index: 0, ...several }
  );
  assert.equal(result.response.ok, true);
  assert.equal(several.events.at(-1)[2].reason, 'listing');
  assert.equal(several.events.at(-1)[2].label, 'Moduli per il mutuo');
  assert.ok(result.response.shown.includes('list'));

  // a category can hold just one file: still a listing, not a "did you mean this?"
  const single = activity();
  await runOfferFilesCall(
    { args: { question: 'Moduli per il mutuo', ids: ['privacy-1'], reason: 'listing' } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 0, index: 0, ...single }
  );
  const end = single.events.at(-1)[2];
  assert.equal(end.reason, 'listing');
  assert.deepEqual(
    end.files.map(f => f.documentId),
    ['privacy-1']
  );
});

test('a listing without a title is called "File disponibili"; a choice without one keeps its question', async () => {
  const listing = activity();
  await runOfferFilesCall(
    { args: { question: '  ', ids: ['privacy-1', 'delega-1'], reason: 'listing' } },
    { catalog: [PRIVACY, DELEGA], round: 0, index: 0, ...listing }
  );
  assert.equal(listing.events.at(-1)[2].label, 'File disponibili');

  const choice = activity();
  await runOfferFilesCall(
    { args: { ids: ['privacy-1', 'delega-1'] } },
    { catalog: [PRIVACY, DELEGA], round: 0, index: 0, ...choice }
  );
  assert.equal(choice.events.at(-1)[2].label, 'Quale file intendi?');
  assert.equal(choice.events.at(-1)[2].reason, 'ambiguous');
});

test('a single file offered as ambiguous or as no exact match is a "did you mean this?"', async () => {
  for (const reason of ['ambiguous', 'no_exact_match', undefined, 'something else']) {
    const a = activity();
    await runOfferFilesCall(
      { args: { question: 'Forse intendevi questo?', ids: ['privacy-1'], reason } },
      { catalog: [PRIVACY], round: 0, index: 0, ...a }
    );
    assert.equal(a.events.at(-1)[2].reason, 'no_exact_match', String(reason));
  }
});

test('every offer_files card that was shown carries the same replaceKey, a failed call carries none', async () => {
  // the model sometimes calls it twice in one reply (a list of 5, then of 6): the later card replaces
  // the earlier one (useConversation `latestByReplaceKey`), whatever its reason, title or files
  const first = activity();
  await runOfferFilesCall(
    { args: { question: 'Comunicazioni di direzione', ids: ['privacy-1', 'delega-1'], reason: 'listing' } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 0, index: 0, ...first }
  );
  const second = activity();
  const result = await runOfferFilesCall(
    { args: { question: 'Quale modulo?', ids: ['privacy-1', 'delega-1', 'policy-1'] } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 1, index: 0, ...second }
  );
  const key = first.events.at(-1)[2].replaceKey;
  assert.equal(typeof key, 'string');
  assert.ok(key);
  assert.equal(second.events.at(-1)[2].replaceKey, key);
  assert.equal(second.events.at(-1)[2].outcome, 'done');

  // a second call is harmless to the model: it is told the card replaces the earlier one
  assert.equal(result.response.ok, true);
  assert.ok(result.response.note.includes('replaces'));

  // nothing valid to show: the earlier card must stay, so the failed end has no key
  const failed = activity();
  const failure = await runOfferFilesCall(
    { args: { question: 'Quale modulo?', ids: ['invented'] } },
    { catalog: [POLICY, PRIVACY, DELEGA], round: 2, index: 0, ...failed }
  );
  assert.ok(failure.response.error);
  assert.equal(failed.events.at(-1)[2].outcome, 'failed');
  assert.equal('replaceKey' in failed.events.at(-1)[2], false);
});

test('the model is told to call offer_files once per reply, in the tool and in the prompt', () => {
  const [declaration] = offerFilesTool().functionDeclarations;
  assert.ok(declaration.description.includes('una volta per risposta'));
});

test('the tool the model sees lists the three reasons and says when to use "listing"', () => {
  const [declaration] = offerFilesTool().functionDeclarations;
  assert.deepEqual(declaration.parameters.properties.reason.enum, ['ambiguous', 'no_exact_match', 'listing']);
  assert.ok(declaration.description.includes('reason "listing"'));
  assert.ok(declaration.parameters.properties.question.description.includes('Moduli per il mutuo'));
});

test('search_archive without list_title tells the model to call it again with one, to show a listing', async () => {
  const { response } = await runSearchArchiveCall(
    { args: { query: '', category: 'Modulistica' } },
    { catalog: [PRIVACY, DELEGA], categories: LIST, round: 0, index: 0, ...activity() }
  );
  assert.ok(response.note.includes('list_title'));
  assert.ok(!response.note.includes('reason "listing"'));
});

// ── listings: how many, in which order, with which date ──────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const NOV_1 = Date.UTC(2026, 10, 1, 12);

/** `n` communications, one a day from the 1st of November: studied documents, as in the dev archive. */
const communications = n =>
  Array.from({ length: n }, (_, i) =>
    entry(`com-${i}`, `Comunicazione ${String(i + 1).padStart(2, '0')}.pdf`, {
      categories: ['Mutuo'],
      date: NOV_1 + i * DAY_MS
    })
  );

test('search_archive lists the most recent studied documents first and returns as many as asked', async () => {
  const catalog = communications(30);
  const { response, events } = await search(
    { query: '', category: 'Mutuo', sort: 'recent', limit: 20 },
    catalog
  );
  assert.equal(response.total, 30);
  assert.equal(response.shown, 20);
  assert.equal(response.sorted, 'recent');
  // the newest first: the 30th of the month's communications, then back
  assert.deepEqual(
    response.files.slice(0, 3).map(f => f.id),
    ['com-29', 'com-28', 'com-27']
  );
  assert.equal(response.files.at(-1).id, 'com-10');
  // each one carries its day (Rome), and says it is a studied document
  assert.equal(response.files[0].date, '2026-11-30');
  assert.equal(response.files[0].mode, 'studied');
  assert.equal(events.at(-1)[2].label, '30 file trovati');
  // 10 more than shown: the model is told to say so and that more can be asked for
  assert.ok(response.note.startsWith('10 more files match'));
  assert.ok(response.note.includes('up to 50'));
});

test('search_archive: the limit is capped at 50, falls back to 10 when it is not a number, and "recent" needs no words', async () => {
  const catalog = communications(60);
  assert.equal((await search({ query: '', sort: 'recent', limit: 200 }, catalog)).response.shown, 50);
  assert.equal((await search({ query: '', sort: 'recent', limit: 'tante' }, catalog)).response.shown, 10);
  assert.equal((await search({ query: '', sort: 'recent' }, catalog)).response.shown, 10);
  assert.equal((await search({ query: '', sort: 'recent', limit: 6 }, catalog)).response.shown, 6);
  // an unknown order is the relevance one; without words, category or "recent" there is still nothing to search
  assert.equal(
    (await search({ query: 'comunicazione', sort: 'alfabetico' }, catalog)).response.sorted,
    'relevance'
  );
  assert.ok((await search({ query: '', sort: 'relevance' }, catalog)).response.error);
});

test('a file without a date has no `date` in the result, and goes last in a recent listing', async () => {
  const catalog = [...communications(2), entry('senza', 'Senza data.pdf', { categories: ['Mutuo'] })];
  const { response } = await search({ query: '', category: 'Mutuo', sort: 'recent' }, catalog);
  assert.deepEqual(
    response.files.map(f => f.id),
    ['com-1', 'com-0', 'senza']
  );
  assert.equal('date' in response.files[2], false);
});

test('the tool the model sees has `sort` and `limit`, and says 6 unless a number is asked for, up to 50', () => {
  const [declaration] = searchArchiveTool(LIST).functionDeclarations;
  const { sort, limit } = declaration.parameters.properties;
  assert.deepEqual(sort.enum, ['relevance', 'recent']);
  assert.equal(limit.type, 'integer');
  assert.ok(limit.description.includes('6'));
  assert.ok(limit.description.includes('50'));
  assert.deepEqual(declaration.parameters.required, ['query']);
  // it covers every document, and never a hand-made list
  assert.ok(declaration.description.includes('anche quelli studiati'));
  assert.ok(declaration.description.includes('sort "recent"'));
});

test('offer_files shows up to fifty files, and drops the rest', async () => {
  const catalog = communications(60);
  const a = activity();
  const result = await runOfferFilesCall(
    { args: { question: 'Comunicazioni', ids: catalog.map(e => e.id), reason: 'listing' } },
    { catalog, round: 0, index: 0, ...a }
  );
  const end = a.events.at(-1)[2];
  assert.equal(end.files.length, 50);
  assert.equal(end.files[0].documentId, 'com-0');
  assert.equal(end.reason, 'listing');
  assert.equal(result.response.ok, true);
  // the model is told it was cut, so it says so to the operator
  assert.ok(result.response.capped.includes('50'));
  // a dozen is a dozen
  const twelve = activity();
  await runOfferFilesCall(
    { args: { question: 'Comunicazioni', ids: catalog.slice(0, 12).map(e => e.id), reason: 'listing' } },
    { catalog, round: 0, index: 0, ...twelve }
  );
  assert.equal(twelve.events.at(-1)[2].files.length, 12);
  assert.equal(
    'capped' in
      (
        await runOfferFilesCall(
          { args: { question: 'x', ids: ['com-0', 'com-1'], reason: 'listing' } },
          { catalog, round: 0, index: 0, ...activity() }
        )
      ).response,
    false
  );
});

test('a card carries the day of each file, when it has one, and nothing else about the date', async () => {
  const catalog = [...communications(1), entry('senza', 'Senza data.pdf')];
  const a = activity();
  await runOfferFilesCall(
    { args: { question: 'Comunicazioni', ids: ['com-0', 'senza'], reason: 'listing' } },
    { catalog, round: 0, index: 0, ...a }
  );
  assert.deepEqual(a.events.at(-1)[2].files, [
    { documentId: 'com-0', documentName: 'Comunicazione 01.pdf', documentDate: '2026-11-01' },
    { documentId: 'senza', documentName: 'Senza data.pdf' }
  ]);
});

test('the tool offer_files says 6 as the rule and 50 as the most, to ask for it', () => {
  const [declaration] = offerFilesTool().functionDeclarations;
  assert.ok(declaration.description.includes('di solito da 1 a 6'));
  assert.ok(declaration.description.includes('fino a 50'));
  assert.ok(declaration.parameters.properties.ids.description.includes('Da 1 a 6 id'));
  assert.ok(declaration.parameters.properties.ids.description.includes('fino a 50'));
});

// ── listings shown by search_archive itself (list_title) ─────────────────────

// the card of a listing: its activity starts as a `file_choice` and ends carrying the files
const cards = events =>
  events.filter(([kind, , payload]) => kind === 'start' && payload.kind === 'file_choice');
const cardEnd = events => events.find(([kind, , payload]) => kind === 'end' && payload.files)?.[2];

test('search_archive with list_title shows the listing card itself, in the order found, and says so to the model', async () => {
  const catalog = communications(8);
  const { response, events } = await search(
    { query: '', category: 'Mutuo', sort: 'recent', limit: 3, list_title: 'Comunicazioni di Direzione' },
    catalog
  );
  // the search row, then one card: a start and a done end, nothing else
  assert.deepEqual(
    events.map(([kind, id]) => [kind, id]),
    [
      ['start', 'archive-0-0'],
      ['end', 'archive-0-0'],
      ['start', 'files-0-0'],
      ['end', 'files-0-0']
    ]
  );
  const [start, end] = [events[2][2], events[3][2]];
  assert.equal(start.kind, 'file_choice');
  assert.equal(end.outcome, 'done');
  assert.equal(end.reason, 'listing');
  assert.equal(end.label, 'Comunicazioni di Direzione');
  assert.equal(end.replaceKey, OFFER_FILES_REPLACE_KEY);
  // the files as `offer_files` would show them, newest first, each with its day
  assert.deepEqual(end.files, [
    { documentId: 'com-7', documentName: 'Comunicazione 08.pdf', documentDate: '2026-11-08' },
    { documentId: 'com-6', documentName: 'Comunicazione 07.pdf', documentDate: '2026-11-07' },
    { documentId: 'com-5', documentName: 'Comunicazione 06.pdf', documentDate: '2026-11-06' }
  ]);

  // the model is told the list is on screen, not to call offer_files, and how many more there are
  assert.equal(response.ok, true);
  assert.equal(response.listed, true);
  assert.equal(response.total, 8);
  assert.equal(response.shown, 3);
  assert.deepEqual(
    response.files.map(f => f.id),
    ['com-7', 'com-6', 'com-5']
  );
  assert.ok(response.files.every(f => !('description' in f)));
  assert.ok(response.note.includes('already sees a list of 3 files'));
  assert.ok(response.note.includes('do not call offer_files'));
  // the counts are facts; what to write under the list is not dictated here, it is the admin's (the system prompt)
  assert.ok(response.note.includes('3 of 8 matching files are shown (5 more are not)'));
  assert.ok(response.note.includes('instructions on lists in the system prompt'));
  for (const wording of ['Write at most', 'one short line', 'say there are', 'ask for more', 'narrow']) {
    assert.ok(!response.note.includes(wording), wording);
  }
});

test('a listing card has the same shape and the same replaceKey as the one offer_files shows, so they never stack', async () => {
  const catalog = communications(4);
  const listed = await search({ query: '', category: 'Mutuo', list_title: 'Comunicazioni' }, catalog);
  const offered = activity();
  await runOfferFilesCall(
    { args: { question: 'Comunicazioni', ids: ['com-0', 'com-1'], reason: 'listing' } },
    { catalog, round: 1, index: 0, ...offered }
  );
  const card = cardEnd(listed.events);
  const other = offered.events.at(-1)[2];
  assert.deepEqual(Object.keys(card).sort(), Object.keys(other).sort());
  assert.equal(card.replaceKey, other.replaceKey);
  assert.equal(cards(listed.events).length, 1);
  assert.equal(cards(offered.events).length, 1);
  // all the files fit: nothing is left out
  assert.ok(listed.response.note.includes('All 4 matching files are shown'));
  assert.ok(!listed.response.note.includes('more are not'));
});

test('search_archive with list_title shows as many files as asked, 6 when no number is given, 50 at most', async () => {
  const catalog = communications(60);
  const base = { query: '', category: 'Mutuo', sort: 'recent', list_title: 'Comunicazioni' };
  const asked = await search({ ...base, limit: 20 }, catalog);
  assert.equal(cardEnd(asked.events).files.length, 20);
  assert.equal(asked.response.shown, 20);
  assert.ok(asked.response.note.includes('20 of 60 matching files are shown (40 more are not)'));
  assert.equal(asked.response.total, 60);

  // no number: the size of the usual card, not the ten of a plain search
  const none = await search(base, catalog);
  assert.equal(cardEnd(none.events).files.length, DEFAULT_LISTING_FILES);
  assert.equal(none.response.shown, DEFAULT_LISTING_FILES);
  assert.equal(cardEnd((await search({ ...base, limit: 'tante' }, catalog)).events).files.length, 6);

  const capped = await search({ ...base, limit: 200 }, catalog);
  assert.equal(cardEnd(capped.events).files.length, MAX_LISTING_FILES);
  assert.equal(capped.response.shown, MAX_LISTING_FILES);
  // the card holds exactly what the model was given, newest first
  assert.equal(cardEnd(capped.events).files[0].documentId, 'com-59');
});

test('search_archive without list_title (or with a blank one) shows no card: it is a search', async () => {
  const catalog = communications(5);
  for (const args of [
    { query: '', category: 'Mutuo', sort: 'recent' },
    { query: '', category: 'Mutuo', sort: 'recent', list_title: '' },
    { query: '', category: 'Mutuo', sort: 'recent', list_title: '   ' },
    { query: '', category: 'Mutuo', sort: 'recent', list_title: 42 }
  ]) {
    const { response, events } = await search(args, catalog);
    assert.equal(response.ok, true);
    assert.equal(response.shown, 5);
    assert.equal('listed' in response, false);
    assert.equal(cards(events).length, 0);
    assert.equal(
      events.some(([, , payload]) => payload.files),
      false
    );
  }
  // a plain search keeps its ten, with no number given
  assert.equal((await search({ query: 'comunicazione' }, communications(30))).response.shown, 10);
});

test('search_archive with list_title but nothing found, or a wrong category, shows no card', async () => {
  const none = await search({ query: 'carburante', list_title: 'Carburante' });
  assert.equal(none.response.total, 0);
  assert.equal('listed' in none.response, false);
  assert.ok(none.response.note.includes('do not invent an id'));
  assert.equal(cards(none.events).length, 0);

  const unknown = await search({ query: '', category: 'Assicurazioni', list_title: 'Assicurazioni' });
  assert.ok(unknown.response.error.includes('unknown category'));
  assert.equal(cards(unknown.events).length, 0);
});

test('the dispatcher passes list_title through, and the functionResponse says the list is on screen', async () => {
  const a = activity();
  const [reply] = await runToolCalls(
    [
      { id: 'c1', name: 'search_archive', args: { query: '', category: 'Modulistica', list_title: 'Moduli' } }
    ],
    { catalog: [PRIVACY, DELEGA], categories: LIST, round: 2, ...a }
  );
  assert.equal(reply.functionResponse.name, 'search_archive');
  assert.equal(reply.functionResponse.response.listed, true);
  const end = cardEnd(a.events);
  assert.equal(end.label, 'Moduli');
  assert.equal(end.reason, 'listing');
  assert.deepEqual(end.files.map(f => f.documentId).sort(), ['delega-1', 'privacy-1']);
  // the card's activity id is `files-<round>-<index>`, the one offer_files uses: unique within a turn
  assert.ok(a.events.some(([, id]) => id === 'files-2-0'));
});

test('a listing of one file stays a listing, and a long title is cut like a question', async () => {
  const one = await search({ query: 'privacy', list_title: 'Moduli privacy' });
  const end = cardEnd(one.events);
  assert.equal(end.reason, 'listing');
  assert.deepEqual(
    end.files.map(f => f.documentId),
    ['privacy-1']
  );
  assert.ok(one.response.note.includes('already sees a list of 1 file on screen'));
  assert.ok(one.response.note.includes('All 1 matching file is shown'));

  const long = await search({ query: 'privacy', list_title: ` ${'T'.repeat(300)} ` });
  assert.equal(cardEnd(long.events).label.length, 200);
});

test('the tool the model sees has an optional `list_title`, and says it is how a listing is shown', () => {
  const [declaration] = searchArchiveTool(LIST).functionDeclarations;
  const { list_title: listTitle } = declaration.parameters.properties;
  assert.equal(listTitle.type, 'string');
  assert.ok(listTitle.description.includes('Comunicazioni di Direzione'));
  assert.ok(!declaration.parameters.required.includes('list_title'));
  // one call, not two: the model is told not to follow it with offer_files, and that without a title nothing is shown
  assert.ok(declaration.description.includes('UNA volta'));
  assert.ok(declaration.description.includes('Senza list_title non viene mostrato niente'));
  // offer_files points the other way, for the lists
  const [offer] = offerFilesTool().functionDeclarations;
  assert.ok(offer.description.includes('lo mostra search_archive con list_title'));
});

// ── the admin's default number for a listing (`listingDefaultFiles`) ─────────

const searchWith = async (args, catalog, extra) => {
  const a = activity();
  const result = await runSearchArchiveCall(
    { args },
    { catalog, categories: LIST, round: 0, index: 0, ...extra, ...a }
  );
  return { ...result, events: a.events };
};

test('search_archive with list_title and no limit shows the admin’s default number of files', async () => {
  const catalog = communications(60);
  const base = { query: '', category: 'Mutuo', sort: 'recent', list_title: 'Comunicazioni' };

  const ten = await searchWith(base, catalog, { listingDefaultFiles: 10 });
  assert.equal(cardEnd(ten.events).files.length, 10);
  assert.equal(ten.response.shown, 10);
  assert.equal(ten.response.total, 60);
  assert.ok(ten.response.note.includes('10 of 60 matching files are shown (50 more are not)'));

  const two = await searchWith(base, catalog, { listingDefaultFiles: 2 });
  assert.equal(two.response.shown, 2);
  assert.deepEqual(
    cardEnd(two.events).files.map(f => f.documentId),
    ['com-59', 'com-58']
  );

  // not given (nothing in the context) or not a usable number: the factory six; above the cap: the cap
  assert.equal((await searchWith(base, catalog, {})).response.shown, DEFAULT_LISTING_FILES);
  assert.equal((await searchWith(base, catalog, { listingDefaultFiles: 'tanti' })).response.shown, 6);
  assert.equal(
    (await searchWith(base, catalog, { listingDefaultFiles: 999 })).response.shown,
    MAX_LISTING_FILES
  );

  // a number asked for beats the default, a bad one falls back to it
  assert.equal(
    (await searchWith({ ...base, limit: 20 }, catalog, { listingDefaultFiles: 10 })).response.shown,
    20
  );
  assert.equal(
    (await searchWith({ ...base, limit: 'tante' }, catalog, { listingDefaultFiles: 10 })).response.shown,
    10
  );
  // a plain search (no title) keeps its ten, whatever the default of the listings
  const plain = await searchWith({ query: '', category: 'Mutuo', sort: 'recent' }, catalog, {
    listingDefaultFiles: 3
  });
  assert.equal(plain.response.shown, 10);
  assert.equal(cards(plain.events).length, 0);
});

test('the dispatcher hands the default number of a listing to search_archive', async () => {
  const a = activity();
  const [reply] = await runToolCalls(
    [
      {
        id: 'c1',
        name: 'search_archive',
        args: { query: '', category: 'Mutuo', list_title: 'Comunicazioni' }
      }
    ],
    { catalog: communications(20), categories: LIST, listingDefaultFiles: 4, round: 0, ...a }
  );
  assert.equal(reply.functionResponse.response.shown, 4);
  assert.equal(cardEnd(a.events).files.length, 4);
});

test('the tools the model sees say the admin’s number as the usual size of a list, and 50 as the most', () => {
  const [search] = searchArchiveTool(LIST, 10).functionDeclarations;
  assert.ok(search.parameters.properties.limit.description.includes('Quanti file restituire. 10 se'));
  assert.ok(search.parameters.properties.limit.description.includes('(10 con list_title)'));
  assert.ok(search.parameters.properties.limit.description.includes('50'));
  const [offer] = offerFilesTool(10).functionDeclarations;
  assert.ok(offer.description.includes('di solito da 1 a 10'));
  assert.ok(offer.description.includes('fino a 50'));
  assert.ok(offer.parameters.properties.ids.description.includes('Da 1 a 10 id'));
  assert.ok(!offer.description.includes('da 1 a 6'));
  // without a number they are the factory ones
  assert.ok(
    searchArchiveTool(LIST).functionDeclarations[0].parameters.properties.limit.description.includes(
      'Quanti file restituire. 6 se'
    )
  );
  assert.ok(offerFilesTool().functionDeclarations[0].description.includes('di solito da 1 a 6'));
});
