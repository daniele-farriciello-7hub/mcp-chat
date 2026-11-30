/**
 * One list of documents without AI in Documenti → Documenti senza AI: a compact row (name, trigger words, what it
 * shows, an on/off switch) that opens into its editor. Everything is part of the shared settings object
 * (`settings.noAiDocumentLists`), so the panel's "Salva" bar applies. The editor asks for the name (also the card's
 * heading in the chat), the words, and what the list shows, by a rule (categories, a word in the name, the order, how
 * many) or by hand (a picker over the indexed documents); the intro line and the "nothing found" message sit in a
 * closed "Altre opzioni". A preview says what it would show right now, with the documents as they are today. One line
 * says which welcome-screen tile shows the list (`tiles`, from `settings.shortcuts`: a link to it in Scorciatoie) or adds
 * one; deleting the list offers to take its tile away too.
 */
'use client';

import { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronRight, CircleAlert, LayoutGrid, Trash2 } from 'lucide-react';
import Button from '@/shared/ui/Button';
import Field from '@/shared/ui/Field';
import SegmentedControl from '@/shared/ui/SegmentedControl';
import Slider from '@/shared/ui/Slider';
import Switch from '@/shared/ui/Switch';
import { HELP_TEXT_CLASS, INPUT_CLASS } from '@/shared/ui/formStyles';
import { claimTriggers } from '@/features/chat/commands/commandSettings';
import {
  LIST_SELECTION,
  LIST_SORT,
  MAX_LIST_NAME_CHARS,
  MAX_NAME_FILTER_CHARS,
  defaultEmptyMessage,
  documentListSummary
} from '@/features/chat/documentLists/documentListSettings';
import { isDocumentListOn, isDocumentListRunnable } from '@/features/chat/documentLists/matchDocumentList';
import { liveRuleCategories, selectDocuments } from '@/features/chat/documentLists/selectDocuments';
import { formatDocumentDay, documentDay } from '@/features/documents/documentDate';
import { COMPACT_LISTING_ABOVE, MAX_LISTING_FILES } from '@/features/documents/listingLimits';
import { foldText } from '@/features/documents/textMatch';
import DocumentPicker from './DocumentPicker';

const quoted = words => words.map(word => `«${word}»`).join(', ');

const SELECTION_OPTIONS = [
  { id: LIST_SELECTION.rule, name: 'Per regola' },
  { id: LIST_SELECTION.fixed, name: 'Scelti a mano' }
];
const SORT_OPTIONS = [
  { id: LIST_SORT.recent, name: 'Più recenti' },
  { id: LIST_SORT.name, name: 'Per nome' }
];

const ERROR_CLASS = 'rounded-xl bg-danger-soft px-3 py-2 text-fs-12 text-danger';

const quotedTitles = tiles =>
  tiles.map(({ shortcut }) => `«${(shortcut.title || '').trim() || 'senza titolo'}»`).join(', ');

/**
 * `tiles` are the welcome-screen tiles that show the list: they would stop showing it (the tile asks the model its
 * question instead), so the admin is told, and may take them away with the list.
 */
function DeleteList({ tiles, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button onClick={() => setConfirming(true)} tooltip="Elimina questo elenco">
        <Trash2 size={13} /> Elimina
      </Button>
    );
  }
  const one = tiles.length === 1;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-danger-soft p-3">
      <p className="text-fs-12 text-danger">
        {tiles.length > 0
          ? `Elimini l’elenco? ${one ? 'Il riquadro' : 'I riquadri'} ${quotedTitles(tiles)} nella schermata iniziale non ${
              one ? 'mostrerà' : 'mostreranno'
            } più i file: ${one ? 'toccandolo' : 'toccandoli'}, la domanda andrà al modello.`
          : 'Elimini l’elenco? Le scorciatoie che lo usano torneranno a fare la domanda al modello.'}{' '}
        La modifica è definitiva solo dopo «Salva».
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onDelete(tiles.length > 0)}
          className="rounded-lg bg-danger px-2.5 py-1 text-fs-12 font-semibold text-white transition hover:opacity-90"
        >
          {tiles.length > 0 ? `Elimina elenco e ${one ? 'riquadro' : 'riquadri'}` : 'Elimina'}
        </button>
        {tiles.length > 0 && (
          <button
            type="button"
            onClick={() => onDelete(false)}
            className="rounded-lg border border-danger px-2.5 py-1 text-fs-12 font-semibold text-danger transition hover:bg-danger hover:text-white"
          >
            Elimina solo l’elenco
          </button>
        )}
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="rounded-lg px-2.5 py-1 text-fs-12 text-slate-soft transition hover:text-ink"
        >
          Annulla
        </button>
      </div>
    </div>
  );
}

/**
 * The "Scorciatoia" line of the editor: the welcome-screen tile that shows this list (and a link to it in Scorciatoie →
 * Riquadri), or a button that adds one. `tiles` is `tilesPointingTo`; `on` says whether the chat would show the list now.
 */
function ShortcutLine({ tiles, on, onAdd, onOpen }) {
  return (
    <div className="flex flex-col gap-1">
      {tiles.length === 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-fs-12 font-semibold text-ink">Scorciatoia</span>
          <button
            type="button"
            onClick={onAdd}
            className="flex items-center gap-1.5 text-fs-12 font-semibold text-brand-600 transition hover:underline"
          >
            <LayoutGrid size={13} /> Aggiungi un riquadro nella schermata iniziale
          </button>
        </div>
      ) : (
        tiles.map(({ index, shortcut }) => (
          <div key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-fs-12 font-semibold text-ink">Scorciatoia</span>
            <span className="min-w-0 text-fs-12 text-slate-soft">
              Riquadro «{(shortcut.title || '').trim() || 'senza titolo'}» nella schermata iniziale
            </span>
            {onOpen && (
              <button
                type="button"
                onClick={() => onOpen(index)}
                className="flex items-center gap-1 text-fs-12 font-semibold text-brand-600 transition hover:underline"
              >
                Apri il riquadro <ArrowUpRight size={13} />
              </button>
            )}
          </div>
        ))
      )}
      {tiles.length > 0 && !on && (
        <p className={HELP_TEXT_CLASS}>
          L’elenco è spento: finché non lo attivi, toccare il riquadro fa la domanda al modello.
        </p>
      )}
    </div>
  );
}

/** What the list would show now: how many, and the first few with their date. */
function Preview({ list, entries, categories }) {
  const shown = useMemo(() => selectDocuments(entries, list, { categories }), [entries, list, categories]);
  const visible = shown.slice(0, 5);
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-line px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-fs-12 font-semibold text-ink">Anteprima</span>
        <span className="text-fs-11 text-slate-soft">
          {shown.length === 0
            ? 'nessun documento'
            : `${shown.length === 1 ? '1 documento' : `${shown.length} documenti`}${
                shown.length > visible.length ? `, i primi ${visible.length}` : ''
              }`}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="text-fs-11 leading-snug text-slate-soft">
          In chat comparirebbe il «Messaggio se non c’è niente» (in Altre opzioni).
        </p>
      ) : (
        <ul className="flex flex-col">
          {visible.map(entry => (
            <li key={entry.id} className="flex items-baseline gap-2 text-fs-11 text-ink">
              <span className="min-w-0 flex-1 truncate" title={entry.name}>
                {entry.name}
              </span>
              <span className="shrink-0 text-fs-10 text-slate-soft">
                {formatDocumentDay(documentDay(entry.date))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The intro line and the "nothing found" message: rarely changed, so closed unless one of them already says something. */
function MoreOptions({ list, set }) {
  const [startOpen] = useState(() => Boolean(list.intro.trim() || list.emptyMessage.trim()));
  return (
    <details open={startOpen}>
      <summary className="w-fit cursor-pointer select-none text-fs-12 font-semibold text-slate-soft transition hover:text-brand-600">
        Altre opzioni
      </summary>
      <div className="mt-2.5 flex flex-col gap-3">
        <Field label="Introduzione" help="La frase sotto la scheda. Vuota: «Ecco i file (N).»">
          <textarea
            rows={2}
            value={list.intro}
            onChange={e => set('intro', e.target.value)}
            className={`${INPUT_CLASS} resize-y`}
          />
        </Field>
        <Field label="Messaggio se non c’è niente" help="Mostrato quando nessun documento corrisponde.">
          <textarea
            rows={2}
            value={list.emptyMessage}
            onChange={e => set('emptyMessage', e.target.value)}
            placeholder={defaultEmptyMessage(list)}
            className={`${INPUT_CLASS} resize-y`}
          />
        </Field>
      </div>
    </details>
  );
}

/**
 * `others` is every other list and every command (anything with a `name` and `triggers`): the words of this list
 * may not belong to any of them. `collisions` is `triggerCollisions` over all of it. `entries` are the indexed
 * documents as catalog entries (`catalogEntryOf`), `categories` the admins' list. `tiles` are the welcome-screen tiles
 * that show this list (`tilesPointingTo`), `onAddTile` adds one, `onOpenTile(index)` opens one in Scorciatoie, and
 * `onDelete(withTiles)` says whether the tiles go with the list.
 */
export default function NoAiDocumentListRow({
  list,
  others,
  collisions,
  entries,
  categories,
  expanded,
  onToggle,
  onChange,
  tiles = [],
  onAddTile,
  onOpenTile,
  onDelete
}) {
  const [turnOnError, setTurnOnError] = useState(false);
  const [triggersText, setTriggersText] = useState(null); // the field while it is being typed; null = from the list
  const [rejected, setRejected] = useState([]); // words the last edit left out because another list or command has them

  const set = (key, value) => onChange({ ...list, [key]: value });
  const incomplete = list.enabled && !isDocumentListOn(list);
  const clashes = collisions.filter(entry => entry.commandIds.includes(list.id));
  const nameOf = id => others.find(other => other.id === id)?.name || id;
  const triggers = list.triggers.filter(word => word.trim());
  const rule = list.selection === LIST_SELECTION.rule;

  // names the rule asks for that are no longer in the admins' list: they match nothing
  const live = liveRuleCategories(list, categories).map(foldText);
  const gone = list.categories.filter(name => !live.includes(foldText(name)));

  const turnOn = value => {
    // a list that cannot show anything is not switched on: its words would go to the model anyway
    if (value && !isDocumentListRunnable(list)) {
      setTurnOnError(true);
      if (!expanded) onToggle(); // the editor opens on the picker, where the reason is
      return;
    }
    setTurnOnError(false);
    set('enabled', value);
  };

  const commitTriggers = () => {
    if (triggersText === null) return;
    const result = claimTriggers(triggersText.split('\n'), others);
    setRejected(result.rejected);
    setTriggersText(null);
    set('triggers', result.triggers);
  };

  const toggleCategory = name =>
    set(
      'categories',
      list.categories.includes(name)
        ? list.categories.filter(item => item !== name)
        : [...list.categories, name]
    );

  return (
    <div
      className={`rounded-xl border transition ${expanded ? 'border-brand-200 shadow-soft' : 'border-line'} ${
        list.enabled ? '' : 'bg-surface/40'
      }`}
    >
      <div className="flex items-center gap-2 pr-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl p-3 text-left transition hover:bg-surface"
        >
          <ChevronRight
            size={15}
            className={`shrink-0 text-slate-soft transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-fs-13 font-semibold text-ink">
              {list.name.trim() || 'Elenco senza nome'}
            </span>
            <span className="block truncate text-fs-11 text-slate-soft">
              {triggers.length ? quoted(triggers) : 'Nessuna parola: parte solo da una scorciatoia'}
            </span>
            <span className="block truncate text-fs-11 text-slate-soft">{documentListSummary(list)}</span>
          </span>
        </button>
        {clashes.length > 0 && (
          <CircleAlert
            size={14}
            className="shrink-0 text-danger"
            aria-label="Parola usata anche da un altro elenco o comando"
          />
        )}
        {incomplete && (
          <span className="shrink-0 rounded-pill bg-danger-soft px-2 py-0.5 text-fs-10 font-semibold text-danger">
            Incompleto
          </span>
        )}
        <Switch
          compact
          checked={list.enabled}
          onChange={turnOn}
          label={`Attiva «${list.name.trim() || 'elenco senza nome'}»`}
        />
      </div>

      {expanded && (
        <div className="@container flex flex-col gap-3 border-t border-line px-3 py-3">
          {turnOnError && <p className={ERROR_CLASS}>Per attivarlo scegli almeno un documento.</p>}
          {incomplete && !turnOnError && (
            <p className={ERROR_CLASS}>
              Incompleto: scegli almeno un documento, altrimenti le sue parole vanno al modello.
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <Field label="Nome" help="Anche il titolo sopra i file in chat.">
              <input
                value={list.name}
                maxLength={MAX_LIST_NAME_CHARS}
                onChange={e => set('name', e.target.value)}
                placeholder="es. Ultime comunicazioni"
                className={INPUT_CLASS}
              />
            </Field>
            <Field
              label="Parole che lo mostrano"
              help="Una per riga. Il messaggio deve essere esattamente questa parola."
            >
              <textarea
                rows={2}
                value={triggersText ?? list.triggers.join('\n')}
                onChange={e => setTriggersText(e.target.value)}
                onBlur={commitTriggers}
                placeholder="es. comunicazioni"
                className={`${INPUT_CLASS} resize-y`}
              />
            </Field>
          </div>
          {rejected.length > 0 && (
            <p className={ERROR_CLASS}>
              {rejected.map(entry => `«${entry.trigger}» è già una parola di «${entry.owner}»`).join('; ')}:
              l’ho tolta da qui.
            </p>
          )}
          {clashes.map(entry => (
            <p key={entry.trigger} className={ERROR_CLASS}>
              «{entry.trigger}» è la parola anche di{' '}
              {quoted(entry.commandIds.filter(id => id !== list.id).map(nameOf))}: parte il primo (un comando
              prima di un elenco). Togline una da uno dei due.
            </p>
          ))}

          <ShortcutLine tiles={tiles} on={isDocumentListOn(list)} onAdd={onAddTile} onOpen={onOpenTile} />

          <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="text-fs-12 font-semibold text-ink">Quali documenti</div>
              <div className="w-full @md:w-64">
                <SegmentedControl
                  ariaLabel="Come si scelgono i documenti"
                  options={SELECTION_OPTIONS}
                  value={list.selection}
                  onChange={value => set('selection', value)}
                />
              </div>
            </div>

            {rule ? (
              <>
                <div>
                  <div className="mb-1.5 text-fs-12 font-semibold text-ink">Categorie</div>
                  {categories.length === 0 && gone.length === 0 ? (
                    <p className="text-fs-11 leading-snug text-slate-soft">
                      Non ci sono categorie (Documenti → Categorie): la regola guarda tutti i documenti.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        {categories.map(name => {
                          const on = list.categories.some(item => foldText(item) === foldText(name));
                          return (
                            <button
                              key={name}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                set(
                                  'categories',
                                  on
                                    ? list.categories.filter(item => foldText(item) !== foldText(name))
                                    : [...list.categories, name]
                                )
                              }
                              className={`rounded-pill border px-2.5 py-1 text-fs-11 font-medium transition ${
                                on
                                  ? 'border-brand-300 bg-brand-50 text-brand-600'
                                  : 'border-line text-slate-soft hover:text-ink'
                              }`}
                            >
                              {name}
                            </button>
                          );
                        })}
                        {gone.map(name => (
                          <button
                            key={`gone-${name}`}
                            type="button"
                            onClick={() => toggleCategory(name)}
                            title="Questa categoria non è più nell’elenco: togliendola la regola smette di cercarla"
                            className="rounded-pill border border-danger px-2.5 py-1 text-fs-11 font-medium text-danger line-through transition hover:bg-danger-soft"
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                      <p className={HELP_TEXT_CLASS}>
                        {gone.length > 0
                          ? 'Le categorie barrate non esistono più: toglile con un clic.'
                          : 'Nessuna scelta: tutti i documenti.'}
                      </p>
                    </>
                  )}
                </div>

                <Field label="Il nome contiene">
                  <input
                    value={list.nameContains}
                    maxLength={MAX_NAME_FILTER_CHARS}
                    onChange={e => set('nameContains', e.target.value)}
                    placeholder="Facoltativo, es. Direzione"
                    className={INPUT_CLASS}
                  />
                </Field>

                <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 @md:grid-cols-2">
                  <div>
                    <div className="mb-1.5 text-fs-12 font-semibold text-ink">Ordine</div>
                    <SegmentedControl
                      ariaLabel="Ordine dei documenti"
                      options={SORT_OPTIONS}
                      value={list.sort}
                      onChange={value => set('sort', value)}
                    />
                  </div>
                  <div>
                    <Slider
                      label="Quanti documenti"
                      reading={list.limit === 1 ? '1 documento' : `${list.limit} documenti`}
                      min={1}
                      max={MAX_LISTING_FILES}
                      step={1}
                      value={list.limit}
                      rangeLabels={['1', `${MAX_LISTING_FILES}`]}
                      onChange={value => set('limit', value)}
                    />
                    {list.limit > COMPACT_LISTING_ABOVE && (
                      <p className={HELP_TEXT_CLASS}>
                        Oltre {COMPACT_LISTING_ABOVE} file: elenco che scorre, non anteprime.
                      </p>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <DocumentPicker
                documents={entries}
                value={list.documentIds}
                onChange={ids => set('documentIds', ids)}
              />
            )}
          </div>

          <Preview list={list} entries={entries} categories={categories} />

          <MoreOptions list={list} set={set} />

          <div className="flex justify-end">
            <DeleteList tiles={tiles} onDelete={onDelete} />
          </div>
        </div>
      )}
    </div>
  );
}
