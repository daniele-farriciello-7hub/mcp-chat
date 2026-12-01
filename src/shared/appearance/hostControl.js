/**
 * Who decides how the chat looks when it runs embedded in 7hub: pure logic, no browser here (appearanceStore.js keeps the
 * state and the storage, and tests load this file as it is).
 *
 * What a host says about its look decides it, in three levels:
 *  · `host`  it sent an `appearance` with at least one known, valid field (the new 7hub: mode, colours, menu theme, font
 *            size): the host wins on everything and the chat offers no appearance settings;
 *  · `mode`  it sent no usable `appearance` but a light/dark `theme` (an older 7hub, which only knows that): the host decides
 *            the mode, the operator's own choice (settings drawer) decides the rest: colour, menu theme, font size, menu style;
 *  · `none`  it sent nothing about its look: the chat behaves as the standalone page, the operator's choice applies.
 * Before the host has spoken the level is unknown (`null`): the settings stay hidden, so they do not appear for a moment and
 * then go away. Only the chat's own start-up look is guessed then (`resolveEmbeddedLook`).
 */
import { LEGACY_PRIMARY } from './palettes';
import { resolveSettings } from './settingsConfig';
import { sanitizeAppearance, sanitizeMode } from './validate';

export const HOST_CONTROLS = ['host', 'mode', 'none'];

/** The strongest wins: a host that has sent a real appearance is not "downgraded" by a later message that carries none. */
export const CONTROL_RANK = { none: 0, mode: 1, host: 2 };

/** `'host' | 'mode' | 'none'` from a stored value; null for anything else (never stored, or tampered with). */
export const sanitizeControl = raw => (HOST_CONTROLS.includes(raw) ? raw : null);

/**
 * True when the host's `appearance` is a valid object with at least one known field (mode, primary colour or id, menu theme
 * or id, font size): that is what makes the host the one who decides. Unknown keys, `version` and invalid values do not count.
 */
export function hostControlsAppearance(raw) {
  return sanitizeAppearance(raw) !== null;
}

/** The level of control of a host message: its raw `appearance` and the old `theme` of its context. */
export function appearanceControl(rawAppearance, theme) {
  if (hostControlsAppearance(rawAppearance)) return 'host';
  return sanitizeMode(theme) ? 'mode' : 'none';
}

/**
 * Whether the operator gets the settings drawer: always on the standalone page; embedded only once the host has spoken, and not
 * when it controls everything. `control` null = the host has not spoken yet.
 */
export const canEditAppearance = (embedded, control) => !embedded || control === 'none' || control === 'mode';

/**
 * What to draw when embedded.
 *  · `control`        'host' | 'mode' | 'none' (while the host has not spoken, the last one it had, or 'host')
 *  · `host`           the host's validated appearance (validate.js#sanitizeAppearance, plus the mode of its old `theme`), or null
 *  · `rememberedMode` the last mode the host sent, kept so a reload does not flash the other one
 *  · `prefs`          the operator's valid settings (settingsConfig.js)
 */
export function resolveEmbeddedLook({ control, host, rememberedMode, prefs, systemDark }) {
  const hostMode = host?.mode ?? rememberedMode ?? 'light';
  if (control === 'none') return resolveSettings(prefs, systemDark);
  if (control === 'mode') return { ...resolveSettings(prefs, systemDark), mode: hostMode };
  return {
    mode: hostMode,
    primary: host?.primary ?? LEGACY_PRIMARY,
    accent: host?.accent ?? null,
    fontSize: host?.fontSize ?? null
  };
}
