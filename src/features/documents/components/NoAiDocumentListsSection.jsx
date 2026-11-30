/**
 * "Documenti senza AI", in the Documents tab: lists of documents that appear in a moment, without the model. Each is a
 * fixed answer to an exact message (or to a shortcut that names it): a card of files, from a Drive folder, picked by hand or by category,
 * with the usual download buttons (features/chat/documentLists). Like the commands without AI of the Database tab
 * (NoAiCommandsSection.jsx) the list is part of the shared settings object (`settings.noAiDocumentLists`), so the
 * panel's "Salva" bar applies — unlike the rest of this tab, which saves as it goes. The admin adds, edits, switches off
 * and deletes them.
 *
 * `commands` are the commands without AI: a word may not belong to a list and to a command, nor to two lists
 * (the Database panel checks the same against the lists). `documents` are the live documents of the archive
 * (Firestore), `categories` the admins' list. `shortcuts` are the welcome-screen tiles (`settings.shortcuts`, the same
 * shared settings object, so the same "Salva" saves them): a list is linked to one of them (or to a new one) from its
 * editor, and on deletion may take it away (features/shortcuts/listTiles.js); `onOpenShortcut(index)` goes to a tile in
 * Scorciatoie. The Drive folders a list can show (`selection: 'drive'`) are read from the `drive` function when the section
 * opens (features/drive/useDriveFolders.js); `onOpenDrive()` takes the admin to the Drive view to connect one.
 */
'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import Button from '@/shared/ui/Button';
import Section from '@/shared/ui/Section';
import { triggerCollisions } from '@/features/chat/commands/matchCommand';
import { createDocumentList } from '@/features/chat/documentLists/documentListSettings';
import { catalogEntryOf } from '@/features/chat/documentLists/selectDocuments';
import { byName } from '@/features/documents/documentDate';
import { INDEXING_STATUS } from '@/features/documents/schema';
import { useDriveFolders } from '@/features/drive/useDriveFolders';
import { withoutTilesPointingTo } from '@/features/shortcuts/listTiles';
import { noAiTargets } from '@/features/shortcuts/noAiTargets';
import NoAiDocumentListRow from './NoAiDocumentListRow';

export default function NoAiDocumentListsSection({
  lists = [],
  commands = [],
  documents = [],
  categories = [],
  onChange,
  shortcuts = [],
  onShortcutsChange = () => {},
  onOpenShortcut,
  onOpenDrive
}) {
  const [expandedId, setExpandedId] = useState(null);
  const { folders: driveFolders, failed: driveFailed } = useDriveFolders();

  // the indexed documents as the chat will see them, by name: what a by-category list picks from and a hand-made list chooses from
  const entries = useMemo(
    () =>
      documents
        .filter(document => document.indexingStatus === INDEXING_STATUS.done)
        .map(document => catalogEntryOf(document, categories))
        .sort(byName),
    [documents, categories]
  );

  // everything that answers an exact message without the model: the words must not repeat across all of it
  const owners = [...commands, ...lists];
  const collisions = triggerCollisions(owners);
  // what a tile can run without the model, to say what a tile does now when the admin picks it
  const targets = useMemo(
    () => noAiTargets({ noAiCommands: commands, noAiDocumentLists: lists }),
    [commands, lists]
  );

  const add = () => {
    // a new list reads a Drive folder, unless none is connected (or they are not known yet): then hand-picked files
    const list = createDocumentList(owners, { driveConnected: Boolean(driveFolders?.length) });
    onChange([...lists, list]);
    setExpandedId(list.id);
  };
  const replace = next => onChange(lists.map(list => (list.id === next.id ? next : list)));
  // `withTiles`: the tiles that show the list go too (otherwise they stay, and ask the model their question)
  const remove = (list, withTiles) => {
    onChange(lists.filter(item => item.id !== list.id));
    if (withTiles) onShortcutsChange(withoutTilesPointingTo(list, shortcuts));
    setExpandedId(null);
  };

  return (
    <Section
      title="Documenti senza AI"
      description="Elenchi di file che compaiono subito, senza passare dal modello e senza consumare token. Scrivere esattamente una parola dell’elenco, o toccare la sua scorciatoia, mostra i file con i pulsanti per scaricarli; una frase più lunga va al modello."
    >
      {lists.length === 0 && (
        <p className="rounded-xl bg-surface px-3 py-3 text-center text-fs-12 text-slate-soft">
          Nessun elenco: ogni messaggio va al modello.
        </p>
      )}

      <div className="flex flex-col gap-2">
        {lists.map(list => (
          <NoAiDocumentListRow
            key={list.id}
            list={list}
            others={owners.filter(other => other.id !== list.id)}
            collisions={collisions}
            entries={entries}
            categories={categories}
            expanded={expandedId === list.id}
            onToggle={() => setExpandedId(expandedId === list.id ? null : list.id)}
            onChange={replace}
            shortcuts={shortcuts}
            targets={targets}
            onShortcutsChange={onShortcutsChange}
            onOpenTile={onOpenShortcut}
            driveFolders={driveFolders}
            driveFailed={driveFailed}
            onOpenDrive={onOpenDrive}
            onDelete={withTiles => remove(list, withTiles)}
          />
        ))}
      </div>

      <div>
        <Button onClick={add}>
          <Plus size={14} /> Aggiungi elenco
        </Button>
      </div>
    </Section>
  );
}
