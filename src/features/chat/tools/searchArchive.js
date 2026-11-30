/**
 * `search_archive` tool: finds files among all the indexed documents, whatever their mode — the archive-only ones
 * (`mode: 'archive'`), which are not in the system prompt, and the studied ones. The model gives some words, if
 * it knows which a category, and how many it wants and in which order; it gets back up to that many files (id,
 * name, description, categories, mode, date) and then hands them over with `offer_files` (several candidates or an
 * approximate match) or `share_file` (one clear match). Those two accept the ids found here: they validate against
 * the whole catalog.
 *
 * A listing ("che moduli ci sono per il mutuo?", "mostrami le ultime 15 comunicazioni di Direzione") is one call
 * of this tool: the model adds `list_title`, the heading of the list, and the tool itself puts the card on screen
 * (`showListingCard`, the one `offer_files` shows with reason "listing") with the files in the order found, then
 * tells the model the list is already there, not to repeat it and how many of how many are shown. What to write
 * under the list is not said here: it is the admin's (`listingInstructions`, in the system prompt, Modello IA → Uso
 * dei documenti), as is how many files a listing shows when no number is asked (`listingDefaultFiles`). It used to
 * be two calls, this one and then `offer_files`, and a light model (gemini-3.5-flash-lite) searched and then wrote
 * "Ecco le comunicazioni…" in text without the second call, so no card appeared. Without `list_title` nothing is
 * shown: the tool is a search, whose result the model delivers, reads or offers. The activity row of the search
 * stays (it is not drawn in the chat, it only says how many were found in the history); the card is its own
 * activity.
 *
 * Why the studied documents are searched too: a listing is a job for this tool, not for the model reading the
 * system prompt's list. Asked for "the communications sent by Direzione, most recent first", the model composed
 * the list from the prompt and dropped the newest ones; here the filter and the order are exact (`sort:
 * 'recent'` orders by the document's date, documents/documentDate.js) and `limit` says how many, up to 50. The
 * prompt only carries the studied documents' cards, with no date, and adding one to every line of every message
 * would cost tokens on each turn for something this tool answers on demand.
 *
 * The search runs in the browser over the catalog the chat already holds (documents/searchArchive.js: folded
 * text, a score by where each word is found, no embeddings), so it costs nothing and needs no round trip.
 *
 * The activity rows say it in plain words ("Cerco nell'archivio", "3 file trovati"), never the query.
 */
import {
  DEFAULT_SEARCH_RESULTS,
  MAX_SEARCH_RESULTS,
  SEARCH_SORT,
  searchArchive
} from '@/features/documents/searchArchive';
import { documentDay } from '@/features/documents/documentDate';
import {
  DEFAULT_LISTING_FILES,
  clampListingLimit,
  listingDefaultFilesOf
} from '@/features/documents/listingLimits';
import { showListingCard } from './offerFiles';

export const SEARCH_ARCHIVE_TOOL_NAME = 'search_archive';

/**
 * The tool as the model sees it. `categories` is the admins' list: with it the `category` argument is an
 * enum, so the model picks a real name (a name it still gets wrong is answered with the list, see below).
 * `defaultFiles` is how many files a listing shows when no number is asked for: the admin's `listingDefaultFiles`
 * (Modello IA → Uso dei documenti), already clamped to 1–50.
 */
export function searchArchiveTool(categories = [], defaultFiles = DEFAULT_LISTING_FILES) {
  return {
    functionDeclarations: [
      {
        name: SEARCH_ARCHIVE_TOOL_NAME,
        description:
          'Cerca fra tutti i documenti indicizzati — quelli di solo archivio (moduli, contratti, loghi, ' +
          "locandine…), che non sono nell'elenco dei documenti, e anche quelli studiati — per nome, " +
          `descrizione, parole chiave e categoria. Restituisce al massimo ${DEFAULT_SEARCH_RESULTS} file (fino a ` +
          `${MAX_SEARCH_RESULTS} con limit) con id, nome, descrizione, categorie, mode e data. ` +
          'È lo strumento per ogni elenco: quando l\'operatore chiede quali file ci sono ("che moduli ci sono per ' +
          'il mutuo?", "le comunicazioni di Direzione", "mostrami le ultime 15 comunicazioni", "dalla più ' +
          'recente") chiamalo UNA volta con la categoria giusta (e, se serve, qualche parola), sort e limit, e ' +
          "con list_title, il titolo dell'elenco: lo strumento mostra da solo l'elenco con i pulsanti per " +
          'scaricare i file, anche se è uno solo, e tu non chiami offer_files. Senza list_title non viene ' +
          'mostrato niente. Per "gli ultimi", "i più recenti", "dalla più recente" usa sort "recent", e con limit ' +
          "quanti ne servono: non comporre mai a mano un elenco dall'elenco dei documenti, perderesti i più " +
          'recenti. Senza list_title è una semplice ricerca, per trovare un file da consegnare: poi usa ' +
          "offer_files se i candidati sono più d'uno o la corrispondenza è approssimativa, share_file solo se " +
          'ne corrisponde uno solo, chiaramente. Non rispondere mai sul contenuto dei file con mode "archive": ' +
          'i risultati servono solo a trovarli e consegnarli.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'Poche parole che dicono cosa si cerca, come "modulo privacy" o "logo WeUnit bianco". ' +
                'Stringa vuota se vuoi tutta una categoria (o, con sort "recent", tutti i documenti).'
            },
            category: {
              type: 'string',
              ...(categories.length ? { enum: categories } : {}),
              description: 'Facoltativa: restringe ai file di questa categoria.'
            },
            sort: {
              type: 'string',
              enum: Object.values(SEARCH_SORT),
              description:
                '"relevance" (default): i più pertinenti per primi. "recent": dal documento più recente, ' +
                'per "gli ultimi N", "i più recenti", "dalla più recente"; i documenti senza data vanno in fondo.'
            },
            list_title: {
              type: 'string',
              description:
                "Passalo quando l'operatore chiede quali file ci sono (una categoria, un tipo di file, gli " +
                'ultimi N, un elenco): il titolo breve dell\'elenco, senza punto interrogativo ("Comunicazioni di ' +
                'Direzione", "Moduli per il mutuo"). Lo strumento mostra da solo i file trovati come elenco ' +
                "scaricabile, nell'ordine dei risultati. Non passarlo se cerchi un file da consegnare o da leggere."
            },
            limit: {
              type: 'integer',
              description:
                `Quanti file restituire. ${defaultFiles} se l'operatore e le istruzioni ` +
                'dell\'amministratore non indicano un numero; altrimenti quel numero (es. "le ultime 20" → 20), ' +
                `al massimo ${MAX_SEARCH_RESULTS}. Se non lo indichi restituisce ${DEFAULT_SEARCH_RESULTS} file (${defaultFiles} con list_title).`
            }
          },
          required: ['query']
        }
      }
    ]
  };
}

// said to the model with every non-empty result of a search without `list_title`: a category browse must not end
// up as a "did you mean?" card, nor as a list written in the answer, which shows no card at all
const LISTING_HINT =
  'If the operator asked what files exist (a category, a kind of file, the latest ones, "mostrami le ultime N…"), do not write the list in your answer: call search_archive again with the same arguments plus list_title (the heading of the list, e.g. "Comunicazioni di Direzione") and the app shows the files itself, each with a download button.';

const plural = n => (n === 1 ? '1 file trovato' : `${n} file trovati`);

/** What `limit` and `sort` of a call come to: a whole number from 1 to the cap (`fallback` when it is not one), and a known order. */
const requestedLimit = (value, fallback = DEFAULT_SEARCH_RESULTS) => clampListingLimit(value, fallback);
const requestedSort = value => (value === SEARCH_SORT.recent ? SEARCH_SORT.recent : SEARCH_SORT.relevance);

/** One call to `search_archive`. Returns the `{response}` half of a functionResponse. */
export async function runSearchArchiveCall(
  call,
  {
    catalog,
    categories = [],
    listingDefaultFiles = DEFAULT_LISTING_FILES,
    round,
    index,
    onActivityStart,
    onActivityEnd
  }
) {
  const query = typeof call.args?.query === 'string' ? call.args.query : '';
  const category = typeof call.args?.category === 'string' ? call.args.category : '';
  const sort = requestedSort(call.args?.sort);
  // a blank title is no title: the call is a plain search
  const listTitle = typeof call.args?.list_title === 'string' ? call.args.list_title.trim() : '';
  // a listing the model gave no number for is the card's usual size (the admin's `listingDefaultFiles`), not the ten of a search
  const limit = requestedLimit(
    call.args?.limit,
    listTitle ? listingDefaultFilesOf(listingDefaultFiles) : DEFAULT_SEARCH_RESULTS
  );
  const activityId = `archive-${round}-${index}`;
  onActivityStart(activityId, { kind: 'archive', label: "Cerco nell'archivio" });

  // "the latest documents" needs neither words nor a category: it is the whole archive, newest first
  if (!query.trim() && !category.trim() && sort !== SEARCH_SORT.recent) {
    onActivityEnd(activityId, { outcome: 'failed', label: 'Nessuna ricerca' });
    return { response: { error: 'give some words to look for, a category, or both' } };
  }

  const { results, total, unknownCategory } = searchArchive(catalog, {
    query,
    category,
    categories,
    sort,
    limit
  });

  if (unknownCategory) {
    onActivityEnd(activityId, { outcome: 'failed', label: 'Categoria sconosciuta' });
    return {
      response: {
        error: `unknown category "${category}": use one of the list, or search by words only`,
        categories
      }
    };
  }

  onActivityEnd(activityId, {
    outcome: 'done',
    label: total === 0 ? 'Nessun file trovato' : plural(total)
  });

  // a listing: the card is shown here, in the same call, and the model is told it is already on screen
  if (listTitle && results.length) {
    showListingCard(results, { title: listTitle, round, index, onActivityStart, onActivityEnd });
    return {
      response: {
        ok: true,
        total,
        shown: results.length,
        sorted: sort,
        listed: true,
        // so a follow-up in the same reply ("e mandami il primo") has the ids; no descriptions, they are not to be recited
        files: results.map(({ id, name, mode, date }) => ({
          id,
          name,
          mode,
          ...(documentDay(date) ? { date: documentDay(date) } : {})
        })),
        // the technical part only: what to write under the list is the admin's (`listingInstructions`, in the system
        // prompt), so the counts are given as facts, not as a sentence to say
        note:
          `the operator already sees a list of ${results.length} file${results.length === 1 ? '' : 's'} on screen, each with a download button, in this order: do not call offer_files, do not write the list again, do not describe the files. ` +
          (total > results.length
            ? `${results.length} of ${total} matching files are shown (${total - results.length} more are not). `
            : `All ${total} matching file${total === 1 ? ' is' : 's are'} shown. `) +
          'For what to write under the list, follow the instructions on lists in the system prompt.'
      }
    };
  }

  return {
    response: {
      ok: true,
      total,
      shown: results.length,
      // the order asked for: with sort "recent", newest first (a file without a date has no `date` and comes last)
      sorted: sort,
      files: results.map(({ id, name, description, categories: own, mode, date }) => ({
        id,
        name,
        description,
        categories: own,
        mode,
        ...(documentDay(date) ? { date: documentDay(date) } : {})
      })),
      note:
        total === 0
          ? 'no file matches: say so in one line, do not invent an id. Try other words or a category before giving up.'
          : total > results.length
            ? `${total - results.length} more files match: say how many there are in all, and that the operator can ask for more (up to ${MAX_SEARCH_RESULTS}) or narrow by words or category. ${LISTING_HINT}`
            : `offer or deliver them (offer_files / share_file); a file with mode "archive" is never described or read, only delivered. ${LISTING_HINT}`
    }
  };
}
