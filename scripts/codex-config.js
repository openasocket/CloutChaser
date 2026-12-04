'use strict';

// Canonical Crew installer module; standalone personas vendor this file unchanged.
// Let Codex parse/edit TOML: regex replacements can corrupt quoted keys and strings.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  isPlainObject,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
} = require('../lib/fs-safe');

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10000;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(?:cmd|bat)[\s.]*$/i;

function resolveCodexSpawnSpec(binary) {
  if (typeof binary !== 'string' || !binary.trim()) {
    throw new Error('Invalid Codex binary path.');
  }
  if (CONTROL_CHAR_RE.test(binary)) {
    throw new Error('Codex binary path contains rejected control characters.');
  }
  if (/[\s.]$/.test(binary)) {
    throw new Error('Codex binary path must not end with trailing dots or whitespace.');
  }

  // npm's Windows shim cannot be executed with shell:false. Use the known Codex
  // Node entry point, never interpret a batch file or interpolate a shell command.
  const shim = CMD_BATCH_EXT_RE.test(binary);
  if (!shim) {
    return { command: binary, args: ['app-server'], shim: false, entry: null };
  }

  const binDir = path.dirname(binary);
  const entry = path.join(binDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  let entryStat;
  try {
    entryStat = fs.lstatSync(entry);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error('Codex npm entry point unavailable.');
    }
    throw err;
  }
  if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
    throw new Error('Codex npm entry point must be a regular non-symlink file.');
  }

  const realBinDir = fs.realpathSync(binDir);
  const realEntry = fs.realpathSync(entry);
  const rel = path.relative(realBinDir, realEntry);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Codex npm entry point escapes Codex install directory.');
  }

  return {
    command: process.execPath,
    args: [realEntry, 'app-server'],
    shim: true,
    entry: realEntry,
  };
}

function migrationEdits(config) {
  if (!isPlainObject(config)) return [];
  const legacy = config.features?.multi_agent;
  if (typeof legacy !== 'boolean') return [];
  const features = isPlainObject(config.features) ? { ...config.features } : {};
  delete features.multi_agent;
  const edits = [];
  // Explicit modern preferences always win, including an intentional V2 opt-in.
  if (config.agents?.enabled === undefined) {
    if (config.agents) edits.push({ keyPath: 'agents', value: null, mergeStrategy: 'replace' });
    edits.push({ keyPath: 'agents', value: { ...config.agents, enabled: legacy }, mergeStrategy: 'replace' });
    if (!legacy && config.features.multi_agent_v2 === undefined) {
      features.multi_agent_v2 = false;
    }
  }
  // Codex 0.172's nested edits can corrupt a commented inline table. Remove and
  // recreate only the affected table in one batch; retain every other setting.
  // Comments within those migrated tables may be normalized by Codex.
  return [
    { keyPath: 'features', value: null, mergeStrategy: 'replace' },
    ...(Object.keys(features).length ? [{ keyPath: 'features', value: features, mergeStrategy: 'replace' }] : []),
    ...edits,
  ];
}

function migrateCodexConfig({ home, env = process.env, binary, dryRun = false } = {}) {
  if (dryRun) return { changed: false };
  const codexHome = path.resolve(env.CODEX_HOME || path.join(home || env.HOME || os.homedir(), '.codex'));
  const file = path.join(codexHome, 'config.toml');
  let rawConfig;
  try {
    rawConfig = readRegularFileBounded(file, MAX_BYTES, 'Codex config.toml');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { changed: false };
    throw error;
  }
  // This is only a cheap skip, never a TOML parser. Escaped quoted keys go to Codex too.
  if (!/multi_agent(?![\w])|\\[uU]/.test(rawConfig)) return { changed: false };
  if (!binary) throw new Error('Install Codex to migrate its legacy subagent config, then retry.');
  resolveCodexSpawnSpec(binary);
  const result = spawnSync(process.execPath, [__filename, '--migrate'], {
    input: JSON.stringify({ binary, codexHome }),
    env,
    encoding: 'utf8',
    timeout: TIMEOUT_MS + 5000,
    maxBuffer: MAX_BYTES,
    windowsHide: true,
    shell: false,
  });
  if (result.error || result.status !== 0) {
    throw new Error('Codex config migration failed; check the config and update Codex, then retry.');
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error('Codex config migration returned invalid JSON.');
  }
  if (!isPlainObject(parsed) || typeof parsed.changed !== 'boolean') {
    throw new Error('Codex config migration returned unexpected payload.');
  }
  return parsed;
}

async function migrateWithAppServer({ binary, codexHome }) {
  if (typeof codexHome !== 'string' || !codexHome.trim() || CONTROL_CHAR_RE.test(codexHome)) {
    throw new Error('Invalid Codex home directory.');
  }
  const resolvedHome = path.resolve(codexHome);
  const file = path.join(resolvedHome, 'config.toml');
  assertNoAncestorSymlinks(file, 'Codex config.toml');
  const original = readRegularFileBounded(file, MAX_BYTES, 'Codex config.toml');
  const spawnSpec = resolveCodexSpawnSpec(binary);

  const child = spawn(spawnSpec.command, spawnSpec.args, {
    cwd: resolvedHome,
    env: { ...process.env, CODEX_HOME: resolvedHome },
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
  });
  let sequence = 0;
  let buffer = '';
  let receivedBytes = 0;
  const pending = new Map();
  let killTimer;
  const stop = () => {
    // EOF also reaches the native child of npm's Codex launcher. Killing only
    // that launcher can leave an orphaned app-server behind.
    child.stdin.end();
    killTimer ||= setTimeout(() => child.kill('SIGKILL'), 1000);
  };
  child.once('close', () => clearTimeout(killTimer));
  const fail = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  const timer = setTimeout(() => { fail(new Error('Codex config migration timed out.')); stop(); }, TIMEOUT_MS);
  process.once('SIGTERM', stop);
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Codex app-server exited before completing migration.')));
  child.stdin.on('error', fail);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    receivedBytes += Buffer.byteLength(chunk);
    if (receivedBytes > 8 * MAX_BYTES) { fail(new Error('Codex config response exceeds limit.')); stop(); return; }
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch (error) {
        fail(error);
        stop();
        return;
      }
      if (!isPlainObject(message)) {
        fail(new Error('Codex app-server emitted non-object JSON message.'));
        stop();
        return;
      }
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error('Codex rejected configuration migration.'));
      else request.resolve(message.result);
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  try {
    await request('initialize', { clientInfo: { name: 'crew_config_migration', version: '1.0.0' } });
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
    const readResult = await request('config/read', { includeLayers: true });
    const layers = isPlainObject(readResult) && Array.isArray(readResult.layers) ? readResult.layers : [];
    const user = layers.find((layer) => isPlainObject(layer) && isPlainObject(layer.name) && layer.name.type === 'user' && layer.name.file === file);
    if (!user || typeof user.version !== 'string') throw new Error('Codex user config layer unavailable.');
    const edits = migrationEdits(user.config);
    if (!edits.length) return { changed: false };
    const current = readRegularFileBounded(file, MAX_BYTES, 'Codex config.toml');
    if (original !== current) throw new Error('Codex config changed; retry migration.');
    await request('config/batchWrite', { filePath: file, expectedVersion: user.version, edits });
    return { changed: true };
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGTERM', stop);
    stop();
  }
}

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { input += chunk; if (input.length > MAX_BYTES) process.exit(1); });
  process.stdin.on('end', async () => {
    try {
      const payload = JSON.parse(input);
      if (!isPlainObject(payload)) {
        throw new Error('Expected JSON object payload.');
      }
      process.stdout.write(JSON.stringify(await migrateWithAppServer(payload)));
    } catch {
      process.exitCode = 1;
    }
  });
}

module.exports = { migrateCodexConfig, migrationEdits, resolveCodexSpawnSpec };
