'use client';

import { useEffect, useState } from 'react';
import { listDriveSources } from './driveApi';

/**
 * The Drive folders that are connected right now, read once when the component mounts: `{ folders, failed }`.
 * `folders` is `[{ id, name }]` (a source that is a single PDF is not a folder and is left out), ordered by name, and
 * stays null while it loads and when it could not be read (`failed`). What the lists of documents without AI need to
 * offer a folder: it does not poll like the Drive view does (useDriveSources.js), because it only needs the names.
 */
export function useDriveFolders() {
  const [state, setState] = useState({ folders: null, failed: false });

  useEffect(() => {
    let alive = true;
    listDriveSources()
      .then(({ sources }) => {
        if (!alive) return;
        const folders = sources
          .filter(source => source.kind === 'folder')
          .map(({ id, name }) => ({ id, name }));
        setState({ folders, failed: false });
      })
      .catch(error => {
        console.error('[drive] list failed:', error);
        if (alive) setState({ folders: null, failed: true });
      });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}
