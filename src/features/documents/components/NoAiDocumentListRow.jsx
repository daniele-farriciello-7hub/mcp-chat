/**
 * One list of documents without AI in Documenti → Documenti senza AI: a compact row (name, trigger words, what it
 * shows, an on/off switch) that opens into its editor. Everything is part of the shared settings object
 * (`settings.noAiDocumentLists`), so the panel's "Salva" bar applies. The editor asks for the name (also the card's
 * heading in the chat), the words, and what the list shows: from a connected Google Drive folder (or one of its
 * subfolders, with or without the folders below it; the list then follows the folder as the server syncs it), by hand
 * (a picker over the indexed documents) or by category (`selection: 'rule'`: categories, a word in the name); the
 * Drive folder and the category rule have the order and how many. The intro line and the "nothing found" message sit in a closed "Altre opzioni". A preview says what it
 * would show right now, with the documents as they are today. One line links the list to a welcome-screen tile
 * (`settings.shortcuts`): a select of the existing tiles, "Nessuno" or a new tile, with a link to the tile in
 * Scorciatoie; deleting the list offers to take its tile away too.
 */
'use client';

import { useId, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronRight, CircleAlert, Trash2 } from 'lucide-react';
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
import {
  drivePathLabel,
  driveFolderOfDocuments,
  driveSubfolders,
  hasSubfoldersBelow
} from '@/features/chat/documentLists/driveFolders';
import { isDocumentListOn, isDocumentListRunnable } from '@/features/chat/documentLists/matchDocumentList';
import { liveRuleCategories, selectDocuments } from '@/features/chat/documentLists/selectDocuments';
import { formatDocumentDay, documentDay } from '@/features/documents/documentDate';
import { COMPACT_LISTING_ABOVE, MAX_LISTING_FILES } from '@/features/documents/listingLimits';
import { foldText } from '@/features/documents/textMatch';
import {
  linkNewTileToList,
  linkTileToList,
  replacedNote,
  tileOptions,
  tilesPointingTo,
  unlinkTilesFromList
} from '@/features/shortcuts/listTiles';
import DocumentPicker from './DocumentPicker';

const quoted = words => words.map(word => `«${word}»`).join(', ');

const SELECTION_OPTIONS = [
  { id: LIST_SELECTION.drive, name: 'Cartella Drive' },
  { id: LIST_SELECTION.fixed, name: 'Scelti a mano' },
  { id: LIST_SELECTION.rule, name: 'Per categoria' }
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

const SELECT_CLASS =
  'w-full min-w-0 rounded-xl border border-line bg-panel px-3 py-1.5 text-fs-12 text-ink outline-none transition focus:border-brand-300 focus:ring-2 focus:ring-brand-100 @md:w-72';
const NO_TILE = 'none';
const NEW_TILE = 'new';

/**
 * The "Scorciatoia" line of the editor: the welcome-screen tile that shows this list, chosen from a select (the tiles
 * by title, "Nessuno", or a new one) with a link to it in Scorciatoie → Riquadri. A list may be shown by more than one
 * tile (the data allows it): the select shows the first and the others follow as links. Choosing replaces the tile
 * (the others go back to their question), so the note under the select says what was taken away. `shortcuts` are the
 * tiles, `targets` the commands and lists as one list (to say what a tile does now); `on` says whether the chat would
 * show the list now; `onChange(shortcuts)` gets the tiles after the choice, `onOpen(index)` goes to a tile.
 */
function ShortcutLine({ list, shortcuts, targets, on, onChange, onOpen }) {
  const selectId = useId();
  const [note, setNote] = useState(null); // { index, text }: said under the select while that tile is still the one
  const tiles = tilesPointingTo(list, shortcuts);
  const options = tileOptions(list, shortcuts, targets);
  const [first, ...others] = tiles;

  const choose = value => {
    if (value === NO_TILE) {
      onChange(unlinkTilesFromList(list, shortcuts));
      setNote(null);
      return;
    }
    const index = value === NEW_TILE ? shortcuts.length : Number(value);
    const released = tiles.filter(tile => tile.index !== index);
    const text = [
      value === NEW_TILE ? '' : replacedNote(options.find(option => option.index === index)),
      released.length > 0
        ? `${quotedTitles(released)} non ${released.length === 1 ? 'mostra' : 'mostrano'} più questo elenco.`
        : ''
    ]
      .filter(Boolean)
      .join(' ');
    onChange(
      value === NEW_TILE ? linkNewTileToList(list, shortcuts) : linkTileToList(list, shortcuts, index)
    );
    setNote(text ? { index, text } : null);
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label htmlFor={selectId} className="text-fs-12 font-semibold text-ink">
          Scorciatoia
        </label>
        <select
          id={selectId}
          aria-label="Riquadro collegato"
          value={first ? String(first.index) : NO_TILE}
          onChange={e => choose(e.target.value)}
          className={SELECT_CLASS}
        >
          <option value={NO_TILE}>Nessuno</option>
          {options.map(option => (
            <option key={option.index} value={String(option.index)}>
              {option.label}
            </option>
          ))}
          <option value={NEW_TILE}>Nuovo riquadro…</option>
        </select>
        {first && onOpen && (
          <button
            type="button"
            onClick={() => onOpen(first.index)}
            className="flex items-center gap-1 text-fs-12 font-semibold text-brand-600 transition hover:underline"
          >
            Apri il riquadro <ArrowUpRight size={13} />
          </button>
        )}
        {others.length > 0 && (
          <span className="flex flex-wrap items-center gap-x-2 text-fs-12 text-slate-soft">
            + {others.length} {others.length === 1 ? 'altro' : 'altri'}
            {onOpen &&
              others.map(({ index, shortcut }) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => onOpen(index)}
                  className="flex items-center gap-1 font-semibold text-brand-600 transition hover:underline"
                >
                  {quotedTitles([{ shortcut }])} <ArrowUpRight size={13} />
                </button>
              ))}
          </span>
        )}
      </div>
      {note && first?.index === note.index && <p className={HELP_TEXT_CLASS}>{note.text}</p>}
      {tiles.length > 0 && !on && (
        <p className={HELP_TEXT_CLASS}>
          L’elenco è spento: finché non lo attivi, toccare il riquadro fa la domanda al modello.
        </p>
      )}
    </div>
  );
}

/** The order and the number of documents, for the lists that sort and cut (by category, a Drive folder). */
function SortAndLimit({ list, set }) {
  return (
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
  );
}

/**
 * The Drive folder of a list: which connected folder, which of its subfolders (the ones that appear in its documents'
 * paths) and whether the folders below count, then the order and the number. `folders` are the connected folders
 * (`[{ id, name }]`, null while they load or when they could not be read: `failed`). The folder the list holds may be
 * one that is not connected any more, and a subfolder may have no document left: both are shown, marked, so the admin
 * sees why the list is empty. `onChange(fields)` merges the fields into the list.
 */
function DriveFolderPicker({ list, entries, folders, failed, onChange, onOpenDrive }) {
  const subfolders = useMemo(
    () => driveSubfolders(entries, list.driveSourceId),
    [entries, list.driveSourceId]
  );
  const known = folders !== null;
  const current = list.driveSourceId;
  const sourceMissing = known && Boolean(current) && !folders.some(folder => folder.id === current);
  const pathMissing = Boolean(list.drivePath) && !subfolders.includes(list.drivePath);

  if (known && folders.length === 0 && !current) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface px-3 py-2.5 text-fs-12 text-slate-soft">
        <span>Nessuna cartella Drive collegata: collegane una in Documenti → Drive.</span>
        {onOpenDrive && (
          <button
            type="button"
            onClick={onOpenDrive}
            className="flex items-center gap-1 font-semibold text-brand-600 transition hover:underline"
          >
            Apri Drive <ArrowUpRight size={13} />
          </button>
        )}
      </div>
    );
  }

  const choose = id => {
    const folder = (folders ?? []).find(item => item.id === id);
    // another folder has other subfolders: the path is not kept
    onChange({ driveSourceId: id, driveSourceName: folder?.name ?? '', drivePath: '' });
  };
  const storedName = list.driveSourceName || current;
  const showSubfolders = Boolean(current) && (subfolders.length > 0 || pathMissing);

  return (
    <>
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
        <Field label="Cartella">
          <select
            value={current}
            disabled={!known && !current}
            onChange={e => choose(e.target.value)}
            className={INPUT_CLASS}
          >
            {!current && (
              <option value="">
                {known ? 'Scegli una cartella…' : failed ? 'Cartelle non disponibili' : 'Carico le cartelle…'}
              </option>
            )}
            {(folders ?? []).map(folder => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
            {current && (sourceMissing || !known) && (
              <option value={current}>
                {storedName}
                {sourceMissing ? ' (non più collegata)' : ''}
              </option>
            )}
          </select>
        </Field>
        {showSubfolders && (
          <Field label="Sottocartella">
            <select
              value={list.drivePath}
              onChange={e => onChange({ drivePath: e.target.value })}
              className={INPUT_CLASS}
            >
              <option value="">Tutta la cartella</option>
              {subfolders.map(path => (
                <option key={path} value={path}>
                  {drivePathLabel(path)}
                </option>
              ))}
              {pathMissing && (
                <option value={list.drivePath}>{drivePathLabel(list.drivePath)} (non più presente)</option>
              )}
            </select>
          </Field>
        )}
      </div>
      {showSubfolders && hasSubfoldersBelow(subfolders, list.drivePath) && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-fs-12 text-ink">
          <input
            type="checkbox"
            checked={list.includeSubfolders}
            onChange={e => onChange({ includeSubfolders: e.target.checked })}
            className="h-4 w-4 shrink-0 accent-brand-500"
          />
          Anche le sottocartelle
        </label>
      )}
      {sourceMissing && (
        <p className={ERROR_CLASS}>
          Questa cartella non è più collegata a Drive: l’elenco non mostra niente. Sceglierne un’altra, o
          ricollegarla in Documenti → Drive.
        </p>
      )}
      {!sourceMissing && pathMissing && (
        <p className={ERROR_CLASS}>
          Non ci sono documenti indicizzati in «{drivePathLabel(list.drivePath)}»: l’elenco non mostra niente.
          Scegli un’altra sottocartella, o «Tutta la cartella».
        </p>
      )}
      {failed && (
        <p className={HELP_TEXT_CLASS}>
          Non riesco a leggere le cartelle collegate a Drive in questo momento: riapri la pagina tra poco.
        </p>
      )}
      <SortAndLimit list={list} set={(key, value) => onChange({ [key]: value })} />
      <p className={HELP_TEXT_CLASS}>
        I file compaiono nell’elenco da soli, man mano che Drive li porta e vengono indicizzati.
      </p>
    </>
  );
}

/** What the list would show now: how many, and the first few with their date. `emptyHint` says why when it is nothing. */
function Preview({ list, entries, categories, emptyHint }) {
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
        <p className="text-fs-11 leading-snug text-slate-soft">{emptyHint}</p>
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
 * documents as catalog entries (`catalogEntryOf`), `categories` the admins' list. `shortcuts` are the welcome-screen
 * tiles (`settings.shortcuts`) and `targets` the commands and lists as one list (`noAiTargets`): the editor links the
 * list to one of the tiles, or to a new one, through `onShortcutsChange(shortcuts)`; `onOpenTile(index)` opens a tile
 * in Scorciatoie, and `onDelete(withTiles)` says whether the tiles that show the list go with it. `driveFolders` are the
 * connected Drive folders (`[{ id, name }]`, null while unknown, `driveFailed` when they could not be read) and
 * `onOpenDrive()` goes to the Drive view to connect one.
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
  shortcuts = [],
  targets = [],
  onShortcutsChange,
  onOpenTile,
  driveFolders = null,
  driveFailed = false,
  onOpenDrive,
  onDelete
}) {
  const [turnOnError, setTurnOnError] = useState(false);
  const [triggersText, setTriggersText] = useState(null); // the field while it is being typed; null = from the list
  const [rejected, setRejected] = useState([]); // words the last edit left out because another list or command has them

  const set = (key, value) => onChange({ ...list, [key]: value });
  const tiles = tilesPointingTo(list, shortcuts);
  const incomplete = list.enabled && !isDocumentListOn(list);
  const clashes = collisions.filter(entry => entry.commandIds.includes(list.id));
  const nameOf = id => others.find(other => other.id === id)?.name || id;
  const triggers = list.triggers.filter(word => word.trim());
  const driveList = list.selection === LIST_SELECTION.drive;
  // what the admin is still to pick, for the messages: a list without it is not switched on
  const needs = driveList ? 'scegli una cartella Drive' : 'scegli almeno un documento';
  const driveOf = Array.isArray(driveFolders) ? driveFolders : null;
  const driveMissing =
    driveList &&
    Boolean(list.driveSourceId) &&
    driveOf !== null &&
    !driveOf.some(folder => folder.id === list.driveSourceId);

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

  // switching a hand-made list to a Drive folder: when its documents all come from one folder, that folder is chosen
  const chooseSelection = value => {
    if (value === LIST_SELECTION.drive && !list.driveSourceId) {
      const own = driveFolderOfDocuments(entries, list.documentIds);
      const source = own && driveOf?.find(folder => folder.id === own.driveSourceId);
      if (source) {
        onChange({
          ...list,
          selection: value,
          driveSourceId: source.id,
          driveSourceName: source.name,
          drivePath: own.drivePath
        });
        return;
      }
    }
    set('selection', value);
  };
  const changeFields = fields => onChange({ ...list, ...fields });

  const emptyHint = (() => {
    if (list.selection === LIST_SELECTION.fixed && list.documentIds.length === 0) {
      return 'Scegli almeno un documento qui sopra: senza, l’elenco non si può attivare.';
    }
    if (driveList && !list.driveSourceId) {
      return 'Scegli una cartella Drive qui sopra: senza, l’elenco non si può attivare.';
    }
    if (driveMissing) return 'La cartella non è più collegata a Drive: non c’è niente da mostrare.';
    return 'In chat comparirebbe il «Messaggio se non c’è niente» (in Altre opzioni).';
  })();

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
            <span className="block truncate text-fs-11 text-slate-soft">
              {documentListSummary(list, driveFailed ? null : driveOf)}
            </span>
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
          {turnOnError && <p className={ERROR_CLASS}>Per attivarlo {needs}.</p>}
          {incomplete && !turnOnError && (
            <p className={ERROR_CLASS}>Incompleto: {needs}, altrimenti le sue parole vanno al modello.</p>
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

          <ShortcutLine
            list={list}
            shortcuts={shortcuts}
            targets={targets}
            on={isDocumentListOn(list)}
            onChange={onShortcutsChange}
            onOpen={onOpenTile}
          />

          <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="text-fs-12 font-semibold text-ink">Quali documenti</div>
              <div className="w-full @md:w-80">
                <SegmentedControl
                  ariaLabel="Come si scelgono i documenti"
                  options={SELECTION_OPTIONS}
                  value={list.selection}
                  onChange={chooseSelection}
                />
              </div>
            </div>

            {list.selection === LIST_SELECTION.rule ? (
              <>
                <div>
                  <div className="mb-1.5 text-fs-12 font-semibold text-ink">Categorie</div>
                  {categories.length === 0 && gone.length === 0 ? (
                    <p className="text-fs-11 leading-snug text-slate-soft">
                      Non ci sono categorie (Documenti → Categorie): l’elenco guarda tutti i documenti.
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
                            title="Questa categoria non esiste più (Documenti → Categorie): togliendola, l’elenco smette di cercarla"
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

                <SortAndLimit list={list} set={set} />
              </>
            ) : driveList ? (
              <DriveFolderPicker
                list={list}
                entries={entries}
                folders={driveOf}
                failed={driveFailed}
                onChange={changeFields}
                onOpenDrive={onOpenDrive}
              />
            ) : (
              <DocumentPicker
                documents={entries}
                value={list.documentIds}
                onChange={ids => set('documentIds', ids)}
              />
            )}
          </div>

          <Preview list={list} entries={entries} categories={categories} emptyHint={emptyHint} />

          <MoreOptions list={list} set={set} />

          <div className="flex justify-end">
            <DeleteList tiles={tiles} onDelete={onDelete} />
          </div>
        </div>
      )}
    </div>
  );
}
