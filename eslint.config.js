import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const UNIVERSE = ['apps/web/src/features/universe/**'];
const REMOTE = ['apps/web/src/remote/**', 'apps/web/test/remote/**'];

const THREE = {
  group: ['three', 'three/*'],
  message:
    'Only apps/web/src/features/universe may import three.js; elsewhere it lands in the main bundle.',
};

const INTO_REMOTE = {
  regex: '(^|/)remote(/|$)',
  message: 'Nothing outside src/remote and test/remote imports the Remote.',
};

const REMOTE_MESSAGE =
  'The Remote imports no editor, no Universe, no clock and no page of the full view; build the part in src/remote.';

/** What the Remote may not import, wherever it imports from. */
const OUT_OF_REMOTE = [
  {
    regex: '(^|/)features/(hangar|assembly-editor|projects|export-import|universe|clock)(/|$)',
    message: REMOTE_MESSAGE,
  },
  { regex: '(^|/)features/missions/(page|list)(/|$)', message: REMOTE_MESSAGE },
  { regex: '(^|/)features/missions/panel/(SidePanel|AttentionTab)$', message: REMOTE_MESSAGE },
  {
    regex:
      '(^|/)features/missions/start/(StartMissionDialog|LaunchButton|useStartMissionPrefill|effective-may-ask)$',
    message: REMOTE_MESSAGE,
  },
  {
    regex: '(^|/)components/(shell|shell-navigation|open-in-editor-button|appearance-button)$',
    message: REMOTE_MESSAGE,
  },
  {
    regex: '(^|/)appearance$',
    importNames: ['toggleAppearance', 'nextAppearance'],
    message: 'The Remote follows the colour scheme of the device and stores no choice.',
  },
];

/** The entries of the full view (src/router, src/pages, src/main), reached by `prefix`. */
function fullViewEntries(prefix) {
  return { regex: `^${prefix}(router|pages|main)$`, message: REMOTE_MESSAGE };
}

/** The `no-restricted-imports` rule with these patterns; a later block replaces, never merges. */
function restrictedImports(patterns) {
  return { 'no-restricted-imports': ['error', { patterns }] };
}

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}', '**/scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // three.js stays inside the Universe module; the Remote stays apart from the rest.
    files: ['apps/web/**/*.{ts,tsx}'],
    ignores: [...UNIVERSE, ...REMOTE],
    rules: restrictedImports([THREE, INTO_REMOTE]),
  },
  {
    files: UNIVERSE,
    rules: restrictedImports([INTO_REMOTE]),
  },
  // The Remote imports neither the editors nor the Universe nor the pages of the full view. The
  // pages of the full view sit beside src/remote, so the relative path to them depends on depth.
  {
    files: ['apps/web/src/remote/*.{ts,tsx}'],
    rules: restrictedImports([THREE, ...OUT_OF_REMOTE, fullViewEntries('\\.\\./')]),
  },
  {
    // The Remote's folders are one level deep.
    files: ['apps/web/src/remote/*/*.{ts,tsx}'],
    rules: restrictedImports([THREE, ...OUT_OF_REMOTE, fullViewEntries('\\.\\./\\.\\./')]),
  },
  {
    files: ['apps/web/test/remote/**/*.{ts,tsx}'],
    rules: restrictedImports([THREE, ...OUT_OF_REMOTE, fullViewEntries('(\\.\\./)+src/')]),
  },
);
