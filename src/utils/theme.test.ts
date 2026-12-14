import assert from 'node:assert/strict';
import test from 'node:test';
import {
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  getThemeMetaColor,
  parseStoredThemePreference,
  resolveThemePreference,
} from './theme';

test('THEME_STORAGE_KEY and THEME_OPTIONS define all three modes', () => {
  assert.equal(THEME_STORAGE_KEY, 'peergroup-theme-preference');
  assert.deepEqual(
    THEME_OPTIONS.map((opt) => opt.id),
    ['light', 'dark', 'system']
  );
});

test('parseStoredThemePreference accepts valid preferences and falls back safely', () => {
  assert.equal(parseStoredThemePreference('light'), 'light');
  assert.equal(parseStoredThemePreference('dark'), 'dark');
  assert.equal(parseStoredThemePreference('system'), 'system');
  assert.equal(parseStoredThemePreference('invalid-value'), 'dark');
  assert.equal(parseStoredThemePreference(null, 'system'), 'system');
  assert.equal(parseStoredThemePreference(undefined, 'light'), 'light');
});

test('resolveThemePreference respects explicit modes and system preference', () => {
  assert.equal(resolveThemePreference('light', true), 'light');
  assert.equal(resolveThemePreference('light', false), 'light');
  assert.equal(resolveThemePreference('dark', false), 'dark');
  assert.equal(resolveThemePreference('dark', true), 'dark');
  assert.equal(resolveThemePreference('system', true), 'dark');
  assert.equal(resolveThemePreference('system', false), 'light');
});

test('getThemeMetaColor returns deep navy for dark and soft slate for light', () => {
  assert.equal(getThemeMetaColor('dark'), '#030712');
  assert.equal(getThemeMetaColor('light'), '#F4F7FB');
});
