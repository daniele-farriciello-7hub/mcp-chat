/**
 * Tests who decides the look of the chat when it is embedded in 7hub (src/shared/appearance/hostControl.js): a host that sends an
 * `appearance` with something valid in it decides everything (the new 7hub); one that sends only a light/dark `theme` decides the
 * mode (an older 7hub); one that sends nothing leaves the look to the operator. The browser code is loaded as it is
 * (support/src-alias.mjs). Run: npm test.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSrcAlias } from './support/src-alias.mjs';

registerSrcAlias();
const appearance = file => import(new URL(`../../src/shared/appearance/${file}`, import.meta.url).href);
const {
  CONTROL_RANK,
  appearanceControl,
  canEditAppearance,
  hostControlsAppearance,
  resolveEmbeddedLook,
  sanitizeControl
} = await appearance('hostControl.js');
const { DEFAULT_SETTINGS, sanitizeSettings } = await appearance('settingsConfig.js');
const { LEGACY_PRIMARY } = await appearance('palettes.js');
const { sanitizeAppearance } = await appearance('validate.js');

// what the new 7hub sends: resolved colours, the coordinated menu theme and the font size
const NEW_HOST_APPEARANCE = {
  version: 1,
  mode: 'dark',
  primary: { main: '#00a76f', light: '#5be49b', dark: '#007867', contrastText: '#ffffff' },
  accent: {
    start: '#1c252e',
    stops: [
      { color: '#1c252e', at: 0 },
      { color: '#7635dc', at: 100 }
    ],
    animated: false
  },
  fontSize: 14
};

test('an appearance with at least one known valid field makes the host decide the look', () => {
  assert.equal(hostControlsAppearance(NEW_HOST_APPEARANCE), true);
  assert.equal(hostControlsAppearance({ mode: 'light' }), true);
  assert.equal(hostControlsAppearance({ fontSize: 15 }), true);
  assert.equal(hostControlsAppearance({ primary: { main: '#abc' } }), true);
  // 7hub's ids instead of resolved colours
  assert.equal(hostControlsAppearance({ primaryColor: 'preset3' }), true);
  assert.equal(hostControlsAppearance({ navColor: 'aurora' }), true);
});

test('nothing usable in the appearance leaves the look to the operator', () => {
  for (const raw of [
    undefined,
    null,
    '',
    'dark',
    42,
    [],
    {},
    { version: 1 },
    { mode: 'sepia' },
    { fontSize: 'big' },
    { primary: { main: 'blue' } },
    { primaryColor: 'preset99' },
    { navColor: 'default' },
    { unknown: true }
  ]) {
    assert.equal(hostControlsAppearance(raw), false, JSON.stringify(raw));
  }
});

test('it agrees with what the chat would draw: control exactly when sanitizeAppearance keeps something', () => {
  for (const raw of [
    NEW_HOST_APPEARANCE,
    { mode: 'dark' },
    { version: 1 },
    {},
    null,
    { mode: 'x', fontSize: 12 }
  ]) {
    assert.equal(hostControlsAppearance(raw), sanitizeAppearance(raw) !== null);
  }
});

test('control levels: host / mode / none', () => {
  // the new 7hub: appearance and theme
  assert.equal(appearanceControl(NEW_HOST_APPEARANCE, 'dark'), 'host');
  // an appearance alone is enough
  assert.equal(appearanceControl({ fontSize: 16 }, undefined), 'host');
  // an old 7hub: only the theme (also through the legacy Italian context, which hostBridge turns into `theme`)
  assert.equal(appearanceControl(undefined, 'dark'), 'mode');
  assert.equal(appearanceControl(null, 'light'), 'mode');
  // an appearance that says nothing usable falls back to the theme
  assert.equal(appearanceControl({ version: 1 }, 'dark'), 'mode');
  // nothing, or a theme that is neither light nor dark
  assert.equal(appearanceControl(undefined, undefined), 'none');
  assert.equal(appearanceControl({}, 'sepia'), 'none');
  assert.equal(appearanceControl(null, 42), 'none');
});

test('a stronger control is never replaced by a weaker one', () => {
  assert.ok(CONTROL_RANK.none < CONTROL_RANK.mode);
  assert.ok(CONTROL_RANK.mode < CONTROL_RANK.host);
});

test('the settings are offered standalone always, embedded only once the host has spoken and does not decide everything', () => {
  assert.equal(canEditAppearance(false, null), true);
  assert.equal(canEditAppearance(false, 'host'), true);
  // embedded: not before the host has spoken (no flash of the entry), not when it decides the look
  assert.equal(canEditAppearance(true, null), false);
  assert.equal(canEditAppearance(true, 'host'), false);
  assert.equal(canEditAppearance(true, 'mode'), true);
  assert.equal(canEditAppearance(true, 'none'), true);
});

test('a remembered control is read strictly', () => {
  assert.equal(sanitizeControl('host'), 'host');
  assert.equal(sanitizeControl('mode'), 'mode');
  assert.equal(sanitizeControl('none'), 'none');
  for (const raw of [null, undefined, '', 'pending', 'HOST', 1, {}]) assert.equal(sanitizeControl(raw), null);
});

// the operator's own choice: dark, a preset colour, a menu theme, a bigger font
const prefs = sanitizeSettings({ mode: 'dark', primaryColor: 'preset3', navColor: 'aurora', fontSize: 16 });
const look = (control, host, extra = {}) =>
  resolveEmbeddedLook({ control, host, rememberedMode: null, prefs, systemDark: false, ...extra });

test("host: the host decides everything, the operator's choice does not count", () => {
  const host = sanitizeAppearance(NEW_HOST_APPEARANCE);
  const drawn = look('host', host);
  assert.equal(drawn.mode, 'dark');
  assert.deepEqual(drawn.primary, host.primary);
  assert.deepEqual(drawn.accent, host.accent);
  assert.equal(drawn.fontSize, 14);
});

test("host: what the host leaves out is the chat's own default, not the operator's", () => {
  const drawn = look('host', { mode: 'light' });
  assert.equal(drawn.mode, 'light');
  assert.deepEqual(drawn.primary, LEGACY_PRIMARY);
  assert.equal(drawn.accent, null);
  assert.equal(drawn.fontSize, null);
});

test('host: before the host has spoken, the mode it last sent (light if none) and the original blue', () => {
  assert.equal(look('host', null).mode, 'light');
  assert.equal(look('host', null, { rememberedMode: 'dark' }).mode, 'dark');
  assert.deepEqual(look('host', null).primary, LEGACY_PRIMARY);
});

test("mode: the mode is the host's, everything else the operator's", () => {
  const drawn = look('mode', { mode: 'light' });
  assert.equal(drawn.mode, 'light');
  const own = look('none', null);
  assert.deepEqual(drawn.primary, own.primary);
  assert.deepEqual(drawn.accent, own.accent);
  assert.equal(drawn.fontSize, 16);
  assert.equal(drawn.navStyle, 'classic');
  assert.notDeepEqual(drawn.primary, LEGACY_PRIMARY);
});

test('mode: a host theme of dark wins over the operator\'s mode, and "system" is not consulted', () => {
  const lightPrefs = sanitizeSettings({ ...prefs, mode: 'light' });
  assert.equal(look('mode', { mode: 'dark' }, { prefs: lightPrefs }).mode, 'dark');
  const systemPrefs = sanitizeSettings({ ...prefs, mode: 'system' });
  assert.equal(look('mode', { mode: 'light' }, { prefs: systemPrefs, systemDark: true }).mode, 'light');
});

test("mode: before the host's theme is known, the one it last sent", () => {
  assert.equal(look('mode', null, { rememberedMode: 'dark' }).mode, 'dark');
  assert.equal(look('mode', null).mode, 'light');
});

test('none: the operator\'s choice, as standalone (mode "system" follows the system)', () => {
  assert.equal(look('none', null).mode, 'dark');
  const systemPrefs = sanitizeSettings({ ...prefs, mode: 'system' });
  assert.equal(look('none', null, { prefs: systemPrefs, systemDark: true }).mode, 'dark');
  assert.equal(look('none', null, { prefs: systemPrefs, systemDark: false }).mode, 'light');
  const defaults = look('none', null, { prefs: DEFAULT_SETTINGS });
  assert.equal(defaults.fontSize, null);
  assert.equal(defaults.accent, null);
});
