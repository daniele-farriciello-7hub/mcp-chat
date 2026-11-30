/**
 * `offer_files` tool: when the operator asks for a file and several could be the right one (the light
 * and the dark logo, two formats), or none matches exactly but some come close (a typo, a partial or
 * guessed name), the model does not guess, does not silently correct the request and does not stack
 * several `share_file` cards: it shows the candidates as thumbnails to pick from
 * (`components/FileChoiceCard.jsx`). The pick is handled by the app, with no round trip through the
 * model, and turns into the normal shared-file card (`SharedFileCard.jsx`). Like `share_file`, the card
 * is drawn from document ids alone, so it also comes back after a reload.
 *
 * Why the card is shown (`reason`, which drives its header): `ambiguous` (several files match: "Quale logo
 * intendi?"), `no_exact_match` (none matches exactly, these come close: "Non ho trovato esattamente quello che
 * cerchi") or `listing` (the operator asked what files exist, a category or a kind of file: the header is just
 * the title the model gives it, e.g. "Moduli per il mutuo", and there is no "Nessuno di questi").
 *
 * 1 to 6 files as a rule (the admin's `listingDefaultFiles`, Modello IA → Uso dei documenti; 6 is the factory value),
 * and up to 50 when the operator's message ("mostrami le ultime 20 comunicazioni") or the admin's instructions
 * ("per le comunicazioni mostra le ultime 15") ask for a number (documents/listingLimits.js): the model decides, the
 * handler only enforces the cap. Past a few files the card is a compact scrolling list
 * (`components/FileChoiceCard.jsx`). A single file is a "did you mean this?" and is only meaningful as
 * `no_exact_match`: with `ambiguous` (several files match) fewer than two is a contradiction, so the handler turns
 * it into `no_exact_match` instead of failing. A `listing` of one file stays a listing: a category can hold just one.
 *
 * The ids may be those of any document, archive-only ones included, found with `search_archive`. A listing (the
 * files of a category, the most recent ones, with a download button each) does not need this tool in the usual case:
 * `search_archive` called with a `list_title` shows the same card itself (`showListingCard`), in one call, because a
 * light model searched and then answered in text without ever calling `offer_files`. `reason: 'listing'` stays here
 * for a model that already holds the ids. Each file of the card carries its date (`documentDate`, 'YYYY-MM-DD', when
 * it has one) so a listing "from the most recent" can be read as such.
 *
 * The model's turn ends here: it is told to stop and wait, and the operator's answer either needs
 * nothing more (a file picked) or arrives as a normal message ("Nessuno di questi").
 *
 * One card per reply: the model is told to call it once, but it sometimes calls it again (a list of 5,
 * then the same list with 6). The card of a later successful call carries the same `replaceKey` as the
 * earlier one, so `useConversation` replaces the earlier card with it instead of stacking two.
 */
import { documentDay } from '@/features/documents/documentDate';
import { DEFAULT_LISTING_FILES, MAX_LISTING_FILES } from '@/features/documents/listingLimits';

export const OFFER_FILES_TOOL_NAME = 'offer_files';

/**
 * Constant on purpose: whatever the reason, the files or the title, a reply shows at most one picker, and
 * the last one the model builds is the one it means. Unlike a chart's key (`chartReplaceKey`) it does not
 * depend on the content.
 */
export const OFFER_FILES_REPLACE_KEY = OFFER_FILES_TOOL_NAME;

const MAX_FILES = MAX_LISTING_FILES;
const MAX_QUESTION_CHARS = 200;
const REASONS = ['ambiguous', 'no_exact_match', 'listing'];
// the card's title when a listing comes without one
const DEFAULT_LISTING_LABEL = 'File disponibili';
const DEFAULT_CHOICE_LABEL = 'Quale file intendi?';

/** A file of a card, from a catalog entry or a `search_archive` result (both carry `id`, `name` and `date`). */
const choiceFile = entry => {
  const day = documentDay(entry.date);
  return { documentId: entry.id, documentName: entry.name, ...(day ? { documentDate: day } : {}) };
};

/** The card's heading: what the model wrote (a question, or the title of a listing), else a plain default. */
const cardLabel = (question, reason) =>
  (typeof question === 'string' && question.trim().slice(0, MAX_QUESTION_CHARS)) ||
  (reason === 'listing' ? DEFAULT_LISTING_LABEL : DEFAULT_CHOICE_LABEL);

/**
 * The card of a listing built by a tool that has the files itself, without the model passing their ids back:
 * `search_archive` with a `list_title`. It is the card `offer_files` would show with reason "listing" — same
 * activity kind, same fields and the same `replaceKey`, so it is stored, redrawn and clicked like it, and an
 * `offer_files` call the model still makes in the same reply replaces it instead of stacking a second one.
 * `entries` are in the order to show (at most MAX_FILES are).
 */
export function showListingCard(entries, { title, round, index, onActivityStart, onActivityEnd }) {
  const activityId = `files-${round}-${index}`;
  onActivityStart(activityId, { kind: 'file_choice', label: 'Preparo l’elenco' });
  onActivityEnd(activityId, {
    outcome: 'done',
    label: cardLabel(title, 'listing'),
    files: entries.slice(0, MAX_FILES).map(choiceFile),
    reason: 'listing',
    replaceKey: OFFER_FILES_REPLACE_KEY
  });
}

/**
 * The tool as the model sees it. `defaultFiles` is the usual size of a card, the admin's `listingDefaultFiles`
 * (already clamped to 1–50); the cap of 50 is not the admin's.
 */
export const offerFilesTool = (defaultFiles = DEFAULT_LISTING_FILES) => ({
  functionDeclarations: [
    {
      name: OFFER_FILES_TOOL_NAME,
      description:
        `Mostra all'operatore le anteprime di file dell'archivio fra cui scegliere, con un clic: di solito da 1 a ${defaultFiles}, ` +
        `fino a ${MAX_FILES} solo se l'operatore o le istruzioni dell'amministratore chiedono un numero maggiore. Usalo quando ` +
        'più file potrebbero essere quello giusto e la richiesta non dice quale (la versione chiara e quella ' +
        'scura di un logo, formati diversi), oppure quando nessun file corrisponde esattamente ma alcuni ci ' +
        'vanno vicino (un refuso, un nome parziale o diverso, una sigla indovinata): in quel caso anche un solo ' +
        'file va bene, come "forse intendevi questo?", invece di correggere la richiesta in silenzio. ' +
        'L\'elenco dei file di una categoria o di un tipo ("che moduli ci sono per il mutuo?", "le ultime 20 ' +
        'comunicazioni") di norma non passa di qui: lo mostra search_archive con list_title, in una sola chiamata. ' +
        'Se invece hai già gli id di un elenco da mostrare, usa reason "listing". ' +
        'Non chiamare share_file più volte al posto suo. Chiama offer_files al massimo una volta per risposta, con ' +
        "tutti i file in un'unica chiamata: un secondo richiamo sostituisce l'elenco mostrato prima. Quando " +
        "l'operatore sceglie, l'app gli mostra il file con il pulsante per scaricarlo: tu non devi fare altro. " +
        "Usa solo id che compaiono nell'elenco dei documenti indicizzati o fra i risultati di search_archive. Dopo averlo chiamato chiudi il " +
        "turno con al massimo una frase breve e aspetta: non rispondere alla domanda al posto dell'operatore.",
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description:
              'La domanda, breve, scritta per l\'operatore: ad esempio "Quale logo intendi?". Con reason "listing" ' +
              'non è una domanda ma il titolo dell\'elenco, senza punto interrogativo: ad esempio "Moduli per il mutuo".'
          },
          ids: {
            type: 'array',
            items: { type: 'string' },
            description:
              `Da 1 a ${defaultFiles} id di file (fino a ${MAX_FILES} se l'operatore o le istruzioni chiedono un numero maggiore: ` +
              '"le ultime 20") presi dall\'elenco o da search_archive, i più probabili per primi, o nell\'ordine in cui search_archive ' +
              'li ha restituiti. Un solo id è ammesso con reason "no_exact_match" o "listing"; con "ambiguous" ne servono almeno 2.'
          },
          reason: {
            type: 'string',
            enum: REASONS,
            description:
              '"ambiguous" (default): più file corrispondono davvero e la richiesta non dice quale. ' +
              '"no_exact_match": nessuno corrisponde esattamente, questi sono i più vicini. ' +
              '"listing": l\'operatore ha chiesto quali file ci sono (una categoria, un tipo di file) e questi sono ' +
              "i file disponibili, nessuno dei quali è un'ipotesi o un'alternativa."
          }
        },
        required: ['question', 'ids']
      }
    }
  ]
});

/** One call to `offer_files`. Returns the `{response}` half of a functionResponse. */
export async function runOfferFilesCall(call, { catalog, round, index, onActivityStart, onActivityEnd }) {
  const { question, ids, reason } = call.args || {};
  const activityId = `files-${round}-${index}`;
  onActivityStart(activityId, { kind: 'file_choice', label: 'Preparo le opzioni' });

  // ids that are not in the catalog (invented, or the file was deleted meanwhile) are dropped, not fatal
  const requested = Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string'))] : [];
  const found = requested.map(id => catalog.find(entry => entry.id === id)).filter(Boolean);
  const files = found.slice(0, MAX_FILES).map(choiceFile);

  if (!files.length) {
    onActivityEnd(activityId, { outcome: 'failed', label: 'Nessuna opzione' });
    return { response: { error: 'no valid file id: use ids from the list of indexed documents' } };
  }

  // a single option is by definition a "did you mean this?", whatever the model labelled it, unless it is
  // a listing: a category can hold just one file, and that is still "what is there", not a guess
  const requestedReason = REASONS.includes(reason) ? reason : 'ambiguous';
  const finalReason =
    files.length === 1 && requestedReason !== 'listing' ? 'no_exact_match' : requestedReason;

  onActivityEnd(activityId, {
    outcome: 'done',
    label: cardLabel(question, finalReason),
    files,
    reason: finalReason,
    // only a card that was shown carries the key (the failed path above never does): a failed call leaves
    // the earlier card in place
    replaceKey: OFFER_FILES_REPLACE_KEY
  });
  return {
    response: {
      ok: true,
      shown:
        finalReason === 'listing'
          ? 'the operator sees the files as a list to download from; stop here and wait'
          : 'the operator will pick one; stop here and wait',
      // a second call in the same reply is harmless: the card replaces the earlier one, never adds to it
      note: 'this card replaces any offer_files card already shown in this reply; call offer_files once per reply, with all the files',
      ...(found.length < requested.length
        ? { ignored: 'some ids were not in the list and were dropped' }
        : {}),
      ...(found.length > files.length
        ? { capped: `only the first ${MAX_FILES} files are shown, the most a card can hold: say so` }
        : {})
    }
  };
}
