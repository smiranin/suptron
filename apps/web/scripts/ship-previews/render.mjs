// Draws the still pictures of every ship in every colour that the Unit editor offers, with the
// models, the paint and the light of the Mission Universe. Run it again only when the ships change:
//   mise run ship-previews
// It starts the dev server of the web app, opens the page next to this script in a headless
// Chrome of its own (never the Commander's browser profile) and writes each picture it is sent.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const WEB_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PAGE = '/scripts/ship-previews/index.html';
const OUTPUT_DIR = join(WEB_ROOT, 'src/features/hangar/ship-picker/previews');
/** Where the page sends its pictures; the page reads it from its `save` parameter. */
const SAVE_ADDRESS = '/__ship-previews';
const PICTURE_PREFIX = 'data:image/webp;base64,';
const PREVIEW_EXTENSION = '.webp';
/** A picture name is a model and a colour of the pack, nothing that could leave the folder. */
const PREVIEW_NAME = /^[A-Za-z]+_[A-Za-z]+$/;
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TIMEOUT_MS = 120_000;
/** Above this many bytes, a request from the page is refused. */
const MAX_BODY_BYTES = 2_000_000;

/** Reads the JSON body of a request from the page. */
function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) reject(new Error('The page sent too much at once'));
      else chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

/**
 * A plugin of the dev server that writes each picture the page sends and settles `finished`
 * when the page says it is done or that it failed.
 */
function savePictures(written, finished) {
  return {
    name: 'suptron-save-ship-previews',
    configureServer(server) {
      server.middlewares.use(SAVE_ADDRESS, (request, response) => {
        readJson(request)
          .then(async (body) => {
            if (request.url === '/picture') {
              if (!PREVIEW_NAME.test(body.name) || !body.data.startsWith(PICTURE_PREFIX)) {
                throw new Error(`Not a ship picture: ${body.name}`);
              }
              const bytes = Buffer.from(body.data.slice(PICTURE_PREFIX.length), 'base64');
              await writeFile(join(OUTPUT_DIR, `${body.name}${PREVIEW_EXTENSION}`), bytes);
              written.push(body.name);
            } else if (request.url === '/done') {
              finished.resolve(body.count);
            } else if (request.url === '/failed') {
              finished.reject(new Error(`The page failed: ${body.message}`));
            } else {
              throw new Error(`Unknown address ${request.url}`);
            }
            response.statusCode = 204;
            response.end();
          })
          .catch((error) => {
            finished.reject(error);
            response.statusCode = 500;
            response.end(String(error));
          });
      });
    },
  };
}

/** Stops Chrome and waits until it has gone, so its profile can be removed after it. */
function stopChrome(chrome) {
  if (chrome.exitCode !== null || chrome.signalCode !== null) return Promise.resolve();
  const exited = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill();
  return exited;
}

/** Runs the whole job; the dev server, Chrome and its profile are gone when it returns. */
async function main() {
  let resolveFinished;
  let rejectFinished;
  const done = new Promise((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });
  const finished = { resolve: resolveFinished, reject: rejectFinished };
  const written = [];

  // Old pictures go first, so a ship that left the pack leaves no picture behind.
  await mkdir(OUTPUT_DIR, { recursive: true });
  for (const file of await readdir(OUTPUT_DIR)) {
    if (file.endsWith(PREVIEW_EXTENSION)) await rm(join(OUTPUT_DIR, file));
  }

  const server = await createServer({
    root: WEB_ROOT,
    configFile: join(WEB_ROOT, 'vite.config.ts'),
    logLevel: 'warn',
    server: { port: 0, strictPort: false, host: '127.0.0.1' },
    plugins: [savePictures(written, finished)],
  });
  const profile = await mkdtemp(join(tmpdir(), 'suptron-ship-previews-'));
  let chrome;
  const timer = setTimeout(
    () => finished.reject(new Error(`No answer from the page in ${TIMEOUT_MS} ms`)),
    TIMEOUT_MS,
  );
  try {
    await server.listen();
    const base = server.resolvedUrls?.local[0];
    if (!base) throw new Error('The dev server gave no address');
    const url = new URL(PAGE, base);
    url.searchParams.set('save', SAVE_ADDRESS);
    chrome = spawn(
      process.env.CHROME_PATH ?? DEFAULT_CHROME,
      [
        '--headless=new',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        url.toString(),
      ],
      { stdio: 'ignore' },
    );
    chrome.on('error', (error) => finished.reject(new Error(`Chrome did not start: ${error}`)));
    const count = await done;
    if (written.length !== count) {
      throw new Error(`The page drew ${count} ships, but ${written.length} pictures were written`);
    }
    console.log(`Wrote ${count} ship pictures to ${OUTPUT_DIR}`);
  } finally {
    clearTimeout(timer);
    if (chrome) await stopChrome(chrome);
    await server.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
