// Stages the lobby and relay app (web/online.mjs, its own Fly app cm0102-online) for `fly deploy`, as
// web/deploy/stage.mjs does for the site: the dependencies are installed here, on the host, so the image build needs no
// network (a build behind a TLS proxy cannot reach the npm registry). Then:
//   node web/deploy/online/stage.mjs && cd web/deploy/online/stage && fly deploy
// The folder (gitignored) holds the app's files, its node_modules (npm ci against this folder's package-lock.json),
// the Dockerfile and fly.toml.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(HERE, '../..');
// online.mjs and every file it imports, at any depth (test/online.test.js checks the list).
export const FILES = ['online.mjs', 'onlinepass.mjs', 'onlinefilter.mjs', 'onlinepc.mjs', 'levels.mjs', 'early.mjs', 'features.js'];

export function stageOnline(out = join(HERE, 'stage'), { npm = ['npm'] } = {}) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const f of FILES) copyFileSync(join(WEB, f), join(out, f));
  for (const f of ['package.json', 'package-lock.json', 'Dockerfile', 'fly.toml']) copyFileSync(join(HERE, f), join(out, f));
  execFileSync(npm[0], [...npm.slice(1), 'ci', '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: out, stdio: 'inherit' });
  if (!existsSync(join(out, 'node_modules/ws/package.json'))) throw new Error('the stage has no ws module');
  return { out, ws: JSON.parse(readFileSync(join(out, 'node_modules/ws/package.json'), 'utf8')).version };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = stageOnline(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log(`staged ${r.out} (ws ${r.ws}): cd there and run fly deploy`);
}
