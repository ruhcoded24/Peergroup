import assert from 'node:assert/strict';
import test from 'node:test';
import {
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  getThemeMetaColor,
  parseStoredThemePreference,
  resolveThemePreference,
} from './theme';

test('THEME_STORAGE_KEY and THEME_OPTIONS define only Light and Dark modes', () => {
  assert.equal(THEME_STORAGE_KEY, 'peergroup-theme-preference');
  assert.deepEqual(
    THEME_OPTIONS.map((opt) => opt.id),
    ['light', 'dark']
  );
});

test('parseStoredThemePreference accepts light and dark and falls back safely', () => {
  assert.equal(parseStoredThemePreference('light'), 'light');
  assert.equal(parseStoredThemePreference('dark'), 'dark');
  assert.equal(parseStoredThemePreference('system'), 'dark');
  assert.equal(parseStoredThemePreference('invalid-value'), 'dark');
  assert.equal(parseStoredThemePreference(null, 'light'), 'light');
  assert.equal(parseStoredThemePreference(undefined, 'dark'), 'dark');
});

test('resolveThemePreference resolves light and dark cleanly', () => {
  assert.equal(resolveThemePreference('light'), 'light');
  assert.equal(resolveThemePreference('dark'), 'dark');
});

test('getThemeMetaColor returns deep navy for dark and soft slate for light', () => {
  assert.equal(getThemeMetaColor('dark'), '#030712');
  assert.equal(getThemeMetaColor('light'), '#F4F7FB');
});
