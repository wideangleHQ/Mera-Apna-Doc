// Local PostgreSQL 17 for development and e2e tests — no Docker or system install needed.
//
// Uses the binaries shipped in the `embedded-postgres` npm package, but copies them (and keeps
// the data directory) under a short path, because Windows cannot start executables whose full
// path exceeds 260 characters. Override the location with DEV_DB_HOME.
//
// Creates two databases: `meraapnadoc` (dev) and `meraapnadoc_test` (e2e tests).
// Stop with Ctrl+C. Alternative: `docker compose up -d` (same port and credentials).
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const PORT = 5433;
const USER = 'mad';
const PASSWORD = 'mad_dev_password';
const DATABASES = ['meraapnadoc', 'meraapnadoc_test'];

const home =
  process.env.DEV_DB_HOME ??
  path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share'), 'meraapnadoc-dev');
const binHome = path.join(home, 'pg17');
const dataDir = path.join(home, 'pgdata');
const exe = (name) => path.join(binHome, 'bin', process.platform === 'win32' ? `${name}.exe` : name);

// 1. Make the binaries available at a short path.
if (!existsSync(exe('postgres'))) {
  const pkg = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  const nativeDir = path.resolve('node_modules', ...pkg.split('/'), 'native');
  if (!existsSync(nativeDir)) throw new Error(`PostgreSQL binaries not found at ${nativeDir}. Run npm install.`);
  console.log(`Copying PostgreSQL binaries to ${binHome} ...`);
  mkdirSync(home, { recursive: true });
  cpSync(nativeDir, binHome, { recursive: true });
}

// 2. Initialise the cluster once.
if (!existsSync(path.join(dataDir, 'PG_VERSION'))) {
  rmSync(dataDir, { recursive: true, force: true });
  const pwfile = path.join(home, '.pwfile');
  writeFileSync(pwfile, PASSWORD);
  const init = spawnSync(
    exe('initdb'),
    [`--pgdata=${dataDir}`, '--auth=password', `--username=${USER}`, `--pwfile=${pwfile}`, '--encoding=UTF8', '--lc-messages=C'],
    { stdio: 'inherit' },
  );
  rmSync(pwfile, { force: true });
  if (init.status !== 0) process.exit(init.status ?? 1);
}

// 3. Run the server in the foreground.
const server = spawn(exe('postgres'), ['-D', dataDir, '-p', String(PORT), '-c', 'listen_addresses=localhost'], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
server.on('exit', (code) => process.exit(code ?? 0));

// 4. Wait until it accepts connections, then create the databases.
const connect = () =>
  new pg.Client({ host: 'localhost', port: PORT, user: USER, password: PASSWORD, database: 'postgres' });
let client;
for (let attempt = 0; ; attempt++) {
  client = connect();
  try {
    await client.connect();
    break;
  } catch (err) {
    await client.end().catch(() => {});
    if (attempt > 60) throw err;
    await new Promise((r) => setTimeout(r, 500));
  }
}
for (const db of DATABASES) {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (rowCount === 0) await client.query(`CREATE DATABASE "${db}"`);
}
await client.end();
console.log(`\nPostgres ready on localhost:${PORT} — databases: ${DATABASES.join(', ')}. Press Ctrl+C to stop.`);

const stop = () => server.kill('SIGINT');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
