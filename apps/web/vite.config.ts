import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** The full door of the server, behind the dev server of the full view. */
const FULL_DOOR = 'http://127.0.0.1:4777';
/** The door of the Remote, behind the dev server of the Remote. */
const REMOTE_DOOR = 'http://127.0.0.1:4778';
/** The mode `vite --mode remote` starts the dev server of the Remote in. */
const REMOTE_MODE = 'remote';
const REMOTE_DEV_PORT = 5174;
const REMOTE_PAGE = '/remote.html';

/** The two pages of the build: the full view and the Remote. */
const PAGES = {
  main: fileURLToPath(new URL('./index.html', import.meta.url)),
  remote: fileURLToPath(new URL('./remote.html', import.meta.url)),
};

/**
 * Answers every page address of the dev server with the page of the Remote, as the door of the
 * Remote does in production. A page address is a request for HTML outside `/api`.
 */
function remotePage(): Plugin {
  return {
    name: 'suptron-remote-page',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const wantsPage =
          request.method === 'GET' &&
          request.headers.accept?.includes('text/html') === true &&
          !request.url?.startsWith('/api');
        if (wantsPage) request.url = REMOTE_PAGE;
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const remote = mode === REMOTE_MODE;
  return {
    plugins: [react(), tailwindcss(), ...(remote ? [remotePage()] : [])],
    server: remote
      ? { port: REMOTE_DEV_PORT, strictPort: true, proxy: { '/api': REMOTE_DOOR } }
      : { proxy: { '/api': FULL_DOOR } },
    build: { rollupOptions: { input: PAGES } },
    test: {
      name: 'web',
      environment: 'jsdom',
      setupFiles: ['./test/setup.ts'],
      css: false,
    },
  };
});
