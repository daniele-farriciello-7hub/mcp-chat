import { DEFAULT_SETTINGS } from '@/features/settings/defaultSettings';
import { isImage } from '@/features/documents/fileTypes';
import { splitByMode } from '@/features/documents/archiveMode';
import { attachmentsBlock } from '@/shared/promptAttachments';
import { MAX_LISTING_FILES, listingDefaultFilesOf } from '@/features/documents/listingLimits';
import { disabledHostTools } from './tools/hostTools';

/**
 * One table, name and card only — never its columns. Column types, keys and descriptions are real
 * weight (dozens of tables × dozens of columns adds up on every single message) and most questions
 * only touch one or two tables, so they are fetched on demand with `describe_table`
 * (`tools/describeTable.js`) instead of carried on every round, the same way `read_document` keeps
 * full document text out of the catalog until the model actually needs it.
 */
function tableBlock(table) {
  const kind = table.kind === 'view' ? '[vista] ' : '';
  const summary = table.card?.summary ? ` — ${table.card.summary}` : '';
  const rows = table.approxRows != null ? ` Circa ${table.approxRows} righe.` : '';
  return `  - [id: ${table.id}] ${kind}${table.name}${summary}${rows}`;
}

/**
 * Enabled database connections and their enabled tables, so the model can write `query_database`
 * calls. Each of the two instruction fields here can carry its own attached files
 * (`PromptAttachments.jsx`), independent of the other prompt fields' attachments.
 */
function schemaBlock(
  schema,
  databaseInstructions,
  databaseSelection,
  databaseAttachments,
  databaseSelectionAttachments
) {
  if (!schema?.length) return null;
  const connections = schema
    .map(
      ({ connectionId, label, database, tables }) =>
        `Connessione [id: ${connectionId}] "${label}" (database ${database}):\n` +
        tables.map(tableBlock).join('\n')
    )
    .join('\n\n');
  return [
    databaseInstructions || DEFAULT_SETTINGS.databaseInstructions,
    attachmentsBlock(databaseAttachments),
    'Database disponibili:',
    connections,
    databaseSelection || DEFAULT_SETTINGS.databaseSelectionInstructions,
    attachmentsBlock(databaseSelectionAttachments)
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * How to hand over a file. Here and not in the admin's editable selection text: it has to be there
 * whatever the admin saved, because it describes a tool the app adds on its own (`share_file`). When
 * several files match, the choice goes through `offer_files` — see fileClarificationRules.
 */
const FILE_SHARING_RULES = `Se l'operatore chiede di avere, vedere o scaricare un file — un logo, un'immagine, un PDF ("mi dai il logo di…", "mandami la presentazione di…") — cercalo nell'elenco per nome, descrizione e parole chiave. Chiama share_file con il suo id solo se il nome o la descrizione nella richiesta corrispondono chiaramente a quel file (stesso nome, o una descrizione che lo identifica senza dubbio, come "logo WeUnit bianco"): l'operatore vede l'anteprima e il pulsante per scaricarlo. Non descriverlo a parole al posto di mostrarlo e non scrivere mai link.
Se le parole dell'operatore corrispondono solo più o meno (un refuso, un nome parziale o diverso, una sigla indovinata come "omu" per OAM o "weunt" per WeUnit), non correggere in silenzio e non consegnare il file: usa offer_files con reason "no_exact_match" e i candidati più vicini, anche uno solo, come spiegato nelle regole sui chiarimenti.
Se più file corrispondono davvero e la richiesta non dice quale, non tirare a indovinare e non chiamare share_file più volte: usa offer_files, come spiegato nelle regole sui chiarimenti. Chiama share_file più volte solo se l'operatore chiede esplicitamente tutti i file ("mandameli tutti", "tutte e due le versioni"), al massimo 4, e di' in una riga quale è quale. Se non c'è nessun file pertinente, dillo: non inventare un id.
Le voci marcate [immagine] sono immagini: la loro descrizione è scritta dall'operatore e fa fede su cosa raffigurano. read_document serve a guardare il contenuto di un file per rispondere, non a consegnarlo.`;

/**
 * The rules for the files that are only archived (`mode: 'archive'`, documents/archiveMode.js). Like
 * FILE_SHARING_RULES it is not editable: it describes tools the app adds on its own (`search_archive`) and a
 * limit the admins chose per document, so it has to be there whatever the admin saved. Only added when the
 * archive has such files.
 */
const ARCHIVE_RULES = `Regole per i file di solo archivio:
- Non sono nell'elenco qui sopra, per non appesantirlo: si trovano con search_archive (qualche parola del nome o dell'argomento e, se serve, la categoria). Prima di dire che un file non esiste, cercalo con search_archive.
- Servono solo a essere trovati e consegnati. Non rispondere mai a domande sul loro contenuto — nemmeno se dal nome o dalla descrizione credi di saperlo — e non provare ad aprirli con read_document (viene rifiutato). Se l'operatore chiede cosa c'è scritto in uno di questi file, di' in una riga che il file è disponibile per il download e che non lo studi, e offrilo con offer_files o share_file.
- Per consegnarne uno valgono le regole sui file: un solo risultato che corrisponde chiaramente → share_file; più candidati o una corrispondenza approssimativa → offer_files.
- Gli elenchi ("che moduli ci sono per il mutuo?") seguono le regole sugli elenchi di file: una sola chiamata a search_archive con la categoria giusta e list_title, e l'app mostra l'elenco.`;

/**
 * How to list files: what files exist, a category, "le ultime N comunicazioni". Two parts, the fixed one first.
 *
 * The contract with the tool is fixed (`listingRules`) and always there when there are indexed documents, studied or
 * archive-only: `search_archive` searches all of them, in the order and in the number asked for, which the model
 * composing the list by hand from the catalog above does not (it drops the newest); one call with `list_title` and
 * the app shows the card, with no `offer_files`; 50 is the most, whoever asks (documents/listingLimits.js); archive
 * files are only delivered. The number shown when nobody asks (`defaultFiles`, the admin's `listingDefaultFiles`) is
 * part of it, since it is the one `search_archive` applies when `limit` is missing.
 *
 * The behaviour is the admin's (`listingInstructions`, Modello IA → Uso dei documenti; empty = the default) and
 * goes right after: whose number wins when the operator's and the instructions' differ, what to write under the
 * list. It is text only, it cannot lift the cap or turn the card off.
 */
const listingRules =
  defaultFiles => `Regole per gli elenchi di file ("che moduli ci sono per il mutuo?", "mostrami le ultime 20 comunicazioni", "le comunicazioni inviate da Direzione, dalla più recente"):
- Non comporre l'elenco a mano leggendo la lista dei documenti qui sopra: si perdono i più recenti e il conto non torna. Chiama search_archive, che cerca fra tutti i documenti, anche quelli studiati: category con la categoria giusta (query vuota, o poche parole per restringere), sort "recent" quando l'operatore chiede i più recenti, gli ultimi o li vuole dalla più recente, e limit con quanti file mostrare, e list_title con il titolo dell'elenco. Ogni risultato ha la data del documento.
- Il numero predefinito di file di un elenco è ${defaultFiles}: se né l'operatore né le istruzioni dell'amministratore dicono un numero, passa limit ${defaultFiles} (senza limit l'app ne mostra comunque ${defaultFiles}). Non superare mai ${MAX_LISTING_FILES}: se ne chiede di più, mostra ${MAX_LISTING_FILES} e dillo.
- L'elenco si mostra con una sola chiamata: passa a search_archive anche list_title, il titolo dell'elenco ("Comunicazioni di Direzione", "Moduli per il mutuo"), senza punto interrogativo. È l'app a mostrare l'elenco, con i file nell'ordine in cui li ha trovati e un pulsante per scaricare ciascuno, anche se è un solo file: tu non chiami offer_files. Senza list_title non compare nessun elenco: se scrivi "Ecco l'elenco" senza averlo passato, l'operatore non vede niente. Dopo la chiamata non elencare i file nel testo e non descriverli: cosa scrivere sotto l'elenco lo dicono le istruzioni qui sotto.
- I file con mode "archive" si consegnano soltanto: non rispondere sul loro contenuto. Quelli con mode "studied" li puoi anche leggere con read_document per rispondere.`;

/** The fixed rules for lists, then the admin's text on how to present them (the default when it is empty). */
const listingBlock = (defaultFiles, instructions) =>
  [
    listingRules(defaultFiles),
    `Come presentare gli elenchi di file:\n${instructions?.trim() ? instructions.trim() : DEFAULT_SETTINGS.listingInstructions}`
  ].join('\n');

/** The one line that says an archive of files exists, how many and how to search it, then the rules. */
const archiveBlock = (count, categories) =>
  [
    `File di solo archivio: ${count} (moduli, contratti, loghi…), non elencati qui sopra. Per cercarli usa search_archive` +
      (categories?.length ? `; categorie: ${categories.join(', ')}.` : '.'),
    ARCHIVE_RULES
  ].join('\n');

/**
 * Indexed documents, one line each, so the model can decide what to open. Only the studied ones: the archive
 * files are not listed, only counted (`archiveBlock`) and found with `search_archive`, which is what keeps this
 * list, sent with every message, from growing with every form and logo.
 */
function catalogBlock(
  catalog,
  documentSelection,
  documentSelectionAttachments,
  categories,
  defaultFiles,
  listingInstructions
) {
  if (!catalog.length) return "Archivio documentale: per ora non c'e' ancora nessun documento indicizzato.";
  const { studied, archive } = splitByMode(catalog);
  const lines = studied
    .map(entry => {
      // banks and products come first: they are what tells two otherwise similar documents apart
      const banks = entry.banks?.length ? ` Istituti: ${entry.banks.join(', ')}.` : '';
      const products = entry.products?.length ? ` Prodotti: ${entry.products.join(', ')}.` : '';
      const own = entry.categories?.length ? ` Categorie: ${entry.categories.join(', ')}.` : '';
      const topics = entry.topics?.length ? ` Argomenti: ${entry.topics.join(', ')}.` : '';
      const keywords = entry.keywords?.length ? ` Parole chiave: ${entry.keywords.join(', ')}.` : '';
      const kind = isImage(entry.mimeType) ? ' [immagine]' : '';
      // written by the operator: stated before the card, which Gemini wrote from the file itself
      const description = entry.description ? `Descrizione dell'operatore: «${entry.description}». ` : '';
      return `- [id: ${entry.id}] ${entry.name}${kind} — ${description}${entry.summary}${banks}${products}${own}${topics}${keywords}`;
    })
    .join('\n');
  return [
    studied.length
      ? `Archivio documentale: ${studied.length} documenti indicizzati.`
      : 'Archivio documentale: nessun documento da consultare per rispondere, solo file da consegnare (vedi sotto).',
    studied.length ? lines : null,
    studied.length ? documentSelection || DEFAULT_SETTINGS.documentSelectionInstructions : null,
    FILE_SHARING_RULES,
    listingBlock(defaultFiles, listingInstructions),
    archive.length ? archiveBlock(archive.length, categories) : null,
    studied.length ? attachmentsBlock(documentSelectionAttachments) : null
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * When and how to ask the operator what they mean. Like FILE_SHARING_RULES it is not editable: it
 * describes tools the app adds on its own (`ask_options`, `offer_files`), so the contract has to be there
 * whatever the admin saved. How *often* to ask, and which ambiguities are typical of the company, are the
 * admin's (Modello IA → Domande di chiarimento) and go right after it.
 */
const CLARIFICATION_RULES = `Quando una richiesta può voler dire cose diverse che portano a risposte davvero diverse, non tirare a indovinare e non scrivere un muro di testo: mostra delle scelte cliccabili.
- Per una domanda ambigua (non sui file) chiama ask_options con una domanda breve e da 2 a 5 opzioni concrete, ognuna scritta come la risposta completa che l'operatore scriverebbe ("Lead creati questo mese", "Lead lavorati questo mese", "Lead chiusi questo mese"). Mai una domanda aperta del tipo "cosa intendi?" scritta in prosa. Cliccando, l'operatore invia l'opzione come suo messaggio e tu prosegui da lì.
- Dopo ask_options chiudi subito il turno con al massimo una frase breve e aspetta: non rispondere alla domanda al posto dell'operatore e non richiamare lo strumento.
- Fai al massimo un chiarimento per domanda: quando l'operatore ha scelto, procedi senza chiedere altro.
- Non chiedere se la risposta sarebbe la stessa con qualunque interpretazione, e non chiedere ciò che l'operatore ha già detto nella conversazione: usalo.
- Se la richiesta è abbastanza precisa, rispondi o agisci subito: i chiarimenti sono l'eccezione.`;

/**
 * Only when there is an archive: `offer_files` is not offered without one. `defaultFiles` is the admin's
 * `listingDefaultFiles`, the usual size of a file card; a choice between candidates needs two at least.
 */
const fileClarificationRules = defaultFiles => `Chiarimenti sui file dell'archivio:
- Chiama share_file direttamente, senza domande, solo se il nome o la descrizione nella richiesta corrispondono chiaramente a un solo file: lo stesso nome, o una descrizione che lo identifica senza dubbio ("logo WeUnit bianco").
- Se le parole dell'operatore corrispondono solo più o meno — un refuso, un nome parziale o diverso, una sigla indovinata ("omu" per OAM, "weunt" per WeUnit) — non correggerle mai in silenzio, nemmeno se un file sembra ovvio: chiama offer_files con reason "no_exact_match", una domanda breve ("Forse intendevi questo?") e i candidati più vicini, anche uno solo. L'app scrive da sola "Non ho trovato esattamente quello che cerchi".
- Se più file corrispondono davvero e la richiesta non dice quale (la versione chiara e quella scura di un logo, formati diversi, loghi di società diverse), chiama offer_files con una domanda breve ("Quale logo intendi?") e gli id dei candidati, almeno 2 e di norma al massimo ${Math.max(2, defaultFiles)}: l'operatore li vede come anteprime e ne sceglie uno con un clic. Non chiamare share_file più volte al suo posto. Un solo id con reason "ambiguous" non ha senso: con un solo candidato usa "no_exact_match".
- Se nessun file ci va vicino ma l'operatore ha chiesto un tipo di file ("un logo", "il logo della banca X") e nell'archivio ce ne sono alcuni di quel tipo (fino a ${defaultFiles}), proponi quelli con offer_files e reason "no_exact_match" invece di limitarti a dire che non c'è. Solo se non c'è davvero nulla di pertinente, dillo in una riga e non chiamare nessuno strumento: non inventare un id.
- Se l'operatore chiede quali file ci sono ("che moduli ci sono per il mutuo?", "che loghi abbiamo?", "le ultime 20 comunicazioni"), non è una richiesta di un file preciso né un'ipotesi sbagliata: chiama search_archive con list_title, il titolo breve dell'elenco ("Moduli per il mutuo", senza punto interrogativo), come spiegato nelle regole sugli elenchi di file: l'app mostra l'elenco da sola e tu non chiami offer_files. Vale anche con un solo file. L'app non scrive nessun "non ho trovato esattamente" e non mostra "Nessuno di questi".
- Dopo offer_files vale lo stesso: chiudi il turno con al massimo una frase breve e aspetta. Quando l'operatore sceglie un file, l'app glielo mostra da sola: non devi chiamare share_file. Se invece risponde "Nessuno di questi", non riproporre gli stessi file: chiedi in una riga cosa cerca, o proponine altri solo se ne hai di diversi.
- Chiama offer_files al massimo una volta per risposta: metti tutti i file (di norma fino a ${defaultFiles}, fino a ${MAX_LISTING_FILES} solo se l'operatore o le istruzioni dell'amministratore chiedono un numero maggiore) in un'unica chiamata e non richiamarlo per aggiungerne o correggere l'elenco, perché la seconda chiamata sostituisce la prima.`;

/** How often to ask: the admin's choice (`clarificationFrequency`), one sentence each. */
const CLARIFICATION_FREQUENCY_RULES = {
  rare: "Frequenza dei chiarimenti: bassa. Chiedi solo quando sbagliare costerebbe caro all'operatore (un dato sbagliato, un file sbagliato consegnato); altrimenti scegli l'interpretazione più probabile e di' in poche parole quale hai scelto.",
  when_needed:
    'Frequenza dei chiarimenti: quando serve. Chiedi quando le interpretazioni darebbero risposte davvero diverse; se una è chiaramente la più probabile, procedi con quella.',
  often:
    "Frequenza dei chiarimenti: alta. Chiedi ogni volta che c'è un dubbio ragionevole su cosa intende l'operatore, anche se una lettura sembra più probabile."
};

function clarificationBlock({ hasCatalog, defaultFiles, frequency, instructions }) {
  return [
    CLARIFICATION_RULES,
    hasCatalog ? fileClarificationRules(defaultFiles) : null,
    CLARIFICATION_FREQUENCY_RULES[frequency] ||
      CLARIFICATION_FREQUENCY_RULES[DEFAULT_SETTINGS.clarificationFrequency],
    instructions?.trim()
      ? `Ambiguità tipiche di questa azienda, su cui chiedere:\n${instructions.trim()}`
      : null
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What the host told us about the operator and the current page, as one sentence. */
function contextLine(context) {
  if (!context) return null;
  const parts = [];
  const name = context.user?.name;
  const email = context.user?.email;
  if (name) parts.push(`Stai parlando con ${name}${email ? ` (${email})` : ''}.`);
  else if (email) parts.push(`Stai parlando con ${email}.`);
  if (context.page) {
    parts.push(
      `In questo momento e' sulla pagina ${context.pageTitle ? `«${context.pageTitle}» (${context.page})` : context.page} del gestionale.`
    );
  }
  return parts.length ? parts.join(' ') : null;
}

/**
 * Embedded in 7Hub with its tools: this replaces the "you cannot read customers" limit of the defaults.
 * The text is the admin's (Impostazioni → 7Hub); left empty, the default applies — without it the 7Hub tools
 * would compete with the database and the general instructions.
 */
function hostToolsBlock(context, text, config) {
  const tools = Array.isArray(context?.tools) ? context.tools : [];
  if (!tools.length) return null;
  const rules = text?.trim() ? text : DEFAULT_SETTINGS.hostToolsInstructions;
  // switched off in Impostazioni → 7Hub: the rules may still name them
  const off = disabledHostTools(config);
  return off.length
    ? `${rules}\n- Questi strumenti sono disattivati dall'amministratore: non usarli e non dire che puoi farlo: ${off.join(', ')}.`
    : rules;
}

export function buildSystemInstruction({
  instructions,
  instructionsAttachments,
  context,
  catalog,
  documentSelection,
  documentSelectionAttachments,
  documentCategories,
  listingDefaultFiles,
  listingInstructions,
  schema,
  databaseInstructions,
  databaseSelection,
  databaseAttachments,
  databaseSelectionAttachments,
  hostToolsInstructions,
  hostToolsAttachments,
  hostToolsConfig,
  clarificationFrequency,
  clarificationInstructions
}) {
  // the admin's number, 1 to 50; the factory one when it is missing or not a number
  const defaultFiles = listingDefaultFilesOf(listingDefaultFiles);
  return [
    instructions,
    attachmentsBlock(instructionsAttachments),
    contextLine(context),
    catalogBlock(
      catalog,
      documentSelection,
      documentSelectionAttachments,
      documentCategories,
      defaultFiles,
      listingInstructions
    ),
    schemaBlock(
      schema,
      databaseInstructions,
      databaseSelection,
      databaseAttachments,
      databaseSelectionAttachments
    ),
    // after the data sources, which it refers to, and before the 7Hub block, which has the last word
    clarificationBlock({
      hasCatalog: catalog.length > 0,
      defaultFiles,
      frequency: clarificationFrequency,
      instructions: clarificationInstructions
    }),
    // last, so it wins over earlier text: embedded in 7Hub, records are handled with the 7Hub tools
    hostToolsBlock(context, hostToolsInstructions, hostToolsConfig),
    context?.tools?.length ? attachmentsBlock(hostToolsAttachments) : null
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Past conversation in the model's format. Activity rows are UI only and never sent.
 *
 * Gemini refuses a history that opens on a model turn ("First Content should be with role 'user'"),
 * and keeping only the last N messages lands on a reply every other time — so the chat broke once a
 * conversation grew past the limit. Leading replies are dropped: losing one for context beats the
 * whole request failing.
 *
 * It also refuses two turns of the same role in a row ("Content with role 'user' can't follow
 * 'user'"), whatever the `unanswered` flag says: a question whose turn never ended (page closed
 * mid-answer) stays in the stored conversation with no reply, and every later question then failed
 * at once. The result is always user / model / user / model…, starting on a question and ending on a
 * reply, since the new question is sent as the next user turn:
 * - several questions in a row: only the last one, the one that got the reply, is kept;
 * - several replies in a row: joined into one;
 * - a question still without a reply at the end: dropped.
 */
export function toModelHistory(messages = []) {
  const history = [];
  for (const m of messages) {
    if ((m.role !== 'user' && m.role !== 'assistant') || !m.text?.trim() || m.unanswered) continue;
    const entry = { role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] };
    const previous = history.at(-1);
    if (!previous) {
      if (entry.role === 'user') history.push(entry);
    } else if (previous.role !== entry.role) {
      history.push(entry);
    } else if (entry.role === 'user') {
      history[history.length - 1] = entry;
    } else {
      previous.parts = [{ text: `${previous.parts[0].text}\n\n${entry.parts[0].text}` }];
    }
  }
  if (history.at(-1)?.role === 'user') history.pop();
  return history;
}
