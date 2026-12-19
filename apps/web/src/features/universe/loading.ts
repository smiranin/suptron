/**
 * The CSS colours of the Universe's area before its world is drawn: the dawn sky, so nothing
 * flashes black on opening. This file imports nothing: the Mission page reads it before the
 * module with three.js is loaded, and `world/world.ts` reads it for the module's own container.
 */
export const LOADING_CSS = {
  background: 'linear-gradient(to bottom, #8d93c8 0%, #c9aac0 55%, #efcaa6 100%)',
  text: '#5d4b5c',
} as const;
