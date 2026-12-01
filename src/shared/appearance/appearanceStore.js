/**
 * Where the chat's appearance is decided.
 *
 *  · Embedded in 7hub, it depends on what the host says about its look (hostControl.js):
 *      - it sent an `appearance` (mode, primary colour, menu theme, font size): the host's settings win and there is no
 *        settings drawer;
 *      - it sent only a light/dark `theme` (an older 7hub): the mode is the host's, the rest is the operator's own choice;
 *      - it sent nothing: the operator's own choice, as standalone.
 *    Until the host has spoken the settings stay hidden, and the chat starts from what it last knew (the mode the host sent,
 *    who decided the look) so a reload has no flash; with nothing remembered, the mode it last received and its original blue.
 *  · Standalone: the operator's own choice from the settings drawer (mode Chiaro / Scuro / Sistema, primary colour,
 *    menu theme + animated glow, menu style, font size: 7hub's own options and ids, settingsConfig.js), kept in localStorage;
 *    "Sistema" follows the operating system and reacts when it changes. Embedded, the same keys are used: the choice made on
 *    the standalone page carries over where the origin shares its storage (a browser that partitions the iframe's keeps them apart).
 *
 * Every change is written to the document root by apply.js, so the whole UI (CSS variables and a `data-theme`
 * attribute, see globals.css) follows live, with no reload and no React state in the components.
 */
'use client';

import { useSyncExternalStore } from 'react';
import { isEmbedded } from '@/shared/embed/hostBridge';
import { HOST_CONTROL_STORAGE_KEY, HOST_MODE_STORAGE_KEY, PREFS_STORAGE_KEY, applyAppearance } from './apply';
import {
  CONTROL_RANK,
  appearanceControl,
  canEditAppearance,
  resolveEmbeddedLook,
  sanitizeControl
} from './hostControl';
import { DEFAULT_SETTINGS, resolveSettings, sanitizeSettings, settingsAreDefault } from './settingsConfig';
import { sanitizeAppearance, sanitizeMode } from './validate';

let started = false;
let embedded = false;
let systemDark = false;
let hostAppearance = null;
// who decides the look, from what the host said: 'host' | 'mode' | 'none', null until it has spoken (hostControl.js)
let hostControl = null;
let rememberedHostMode = null;
let rememberedControl = null;
let prefs = DEFAULT_SETTINGS;
// null until startAppearance() has read the browser: until then (and while hydrating) the server snapshot is used
let snapshot = null;
const listeners = new Set();

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage blocked (private window, third-party iframe): the choice just lasts until the page closes
  }
}

function readPrefs() {
  try {
    return sanitizeSettings(JSON.parse(readStorage(PREFS_STORAGE_KEY) || 'null'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** What to draw right now, from the host and/or the operator's choice (see above). */
function resolve() {
  if (!embedded) return resolveSettings(prefs, systemDark);
  return resolveEmbeddedLook({
    // before the host has spoken: what it did last time, or the host's look as before
    control: hostControl ?? rememberedControl ?? 'host',
    host: hostAppearance,
    rememberedMode: rememberedHostMode,
    prefs,
    systemDark
  });
}

function commit() {
  const next = resolve();
  applyAppearance(next);
  if (embedded && hostAppearance?.mode) writeStorage(HOST_MODE_STORAGE_KEY, hostAppearance.mode);
  // the mode is the host's: the drawer leaves it out, and it does not count as "different from the default"
  const modeLocked = embedded && hostControl === 'mode';
  snapshot = {
    prefs,
    editable: canEditAppearance(embedded, hostControl),
    modeLocked,
    customized: !settingsAreDefault(modeLocked ? { ...prefs, mode: DEFAULT_SETTINGS.mode } : prefs)
  };
  listeners.forEach(listener => listener());
}

/** Reads the stored choice and starts following the system theme. Idempotent; safe to call from any client code. */
export function startAppearance() {
  if (started || typeof window === 'undefined') return;
  started = true;
  embedded = isEmbedded();
  prefs = readPrefs();
  rememberedHostMode = sanitizeMode(readStorage(HOST_MODE_STORAGE_KEY));
  rememberedControl = sanitizeControl(readStorage(HOST_CONTROL_STORAGE_KEY));
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  systemDark = query.matches;
  query.addEventListener('change', event => {
    systemDark = event.matches;
    commit();
  });
  commit();
}

/**
 * The host's appearance, from its `context` or `appearance` message: it is the first of these that tells the chat who decides
 * the look (hostControl.js). The whole state is replaced each time (the host always sends all of it). `legacyTheme` is the old
 * `theme: 'light'|'dark'` of the context, used when the host sends no `mode` of its own, and on its own (no usable
 * `appearance`) it makes the mode the host's and leaves the rest to the operator. A message that says less than an earlier one
 * (a context without `appearance` after one with it) is ignored: once the host has decided the look it keeps deciding it.
 */
export function receiveHostAppearance(raw, legacyTheme) {
  startAppearance();
  const control = appearanceControl(raw, legacyTheme);
  if (hostControl && CONTROL_RANK[control] < CONTROL_RANK[hostControl]) return;
  const clean = sanitizeAppearance(raw) ?? {};
  const mode = clean.mode ?? sanitizeMode(legacyTheme);
  hostAppearance = mode ? { ...clean, mode } : clean;
  hostControl = control;
  if (embedded) writeStorage(HOST_CONTROL_STORAGE_KEY, control);
  commit();
}

/**
 * The operator's own choice (settings drawer): a patch of `{ mode, primaryColor, navColor, navAnimated, navStyle, fontSize }`,
 * validated here, so an unknown id never gets in. Ignored when embedded and the host decides the look.
 */
export function setAppearancePrefs(patch) {
  startAppearance();
  if (!canEditAppearance(embedded, hostControl)) return;
  prefs = sanitizeSettings({ ...prefs, ...patch });
  writeStorage(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  commit();
}

/** Back to the defaults of every option ("Ripristina tutto"); the mode stays when the host decides it. */
export function resetAppearancePrefs() {
  startAppearance();
  setAppearancePrefs(
    embedded && hostControl === 'mode' ? { ...DEFAULT_SETTINGS, mode: prefs.mode } : DEFAULT_SETTINGS
  );
}

const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// not editable, so the drawer's button never shows in the static HTML nor in a frame before the host is known
const serverSnapshot = { prefs: DEFAULT_SETTINGS, editable: false, modeLocked: false, customized: false };

/**
 * `{ prefs, editable, modeLocked, customized }`: `prefs` is `{ mode, primaryColor, navColor, navAnimated, navStyle, fontSize }`;
 * `editable` says whether the operator has settings to change (standalone, or embedded in a host that does not decide the look
 * and has already spoken); `modeLocked` that the mode is the host's (the drawer leaves it out); `customized` that something differs
 * from the defaults, not counting a mode that is the host's.
 */
export function useAppearanceState() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot ?? serverSnapshot,
    () => serverSnapshot
  );
}
