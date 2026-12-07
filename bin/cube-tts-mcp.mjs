#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [command = 'start', ...args] = process.argv.slice(2);
if (command === '--help' || command === '-h' || command === 'help') {
  console.log('Cube TTS MCP: start | install-model | generate --manifest FILE --output-dir DIR\nLocal Streamable HTTP at http://127.0.0.1:31415/mcp. See the installation guide.');
  process.exit(0);
}
if (!['start', 'install-model', 'generate'].includes(command) ||
    (command !== 'generate' && args.length)) {
  throw new Error('Unsupported command or arguments; use --help.');
}
process.umask(0o077);
const data = path.resolve(process.env.CUBE_TTS_DATA_DIR ||
  path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'cube-tts-mcp'));
const model = path.resolve(process.env.CUBE_TTS_MODEL_DIR ||
  path.join(data, 'models', 'kokoro-int8-en-v0_19'));
process.env.CUBE_TTS_MODEL_DIR = model;
fs.mkdirSync(data, { recursive: true, mode: 0o700 });
const exec = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: false, env: process.env });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
};
if (command === 'install-model') {
  exec('bash', [path.join(root, 'scripts', 'install-model.sh')]);
}
for (const name of ['model.int8.onnx', 'voices.bin', 'tokens.txt', 'espeak-ng-data']) {
  if (!fs.existsSync(path.join(model, name))) {
    throw new Error('Model not installed; run cube-tts-mcp install-model explicitly first.');
  }
}
if (command === 'generate') {
  exec(process.execPath, [path.join(root, 'src', 'cli.cjs'), ...args]);
}
// The package runner is deliberately local-only. Remote self-hosted use
// retains the separate source deployment procedure. No automatic downloads.
delete process.env.PORT;
process.env.NODE_ENV = 'development';
process.env.CUBE_TTS_HOST = '127.0.0.1';
process.env.CUBE_TTS_PORT = '31415';
process.env.CUBE_TTS_PUBLIC_BASE_URL = 'http://127.0.0.1:31415';
process.env.CUBE_TTS_ALLOWED_HOSTS = '';
process.env.CUBE_TTS_STATE_ROOT = data;
process.env.CUBE_TTS_JOBS_DIR = path.join(data, 'jobs');
const { start } = await import('../src/mcp-server.mjs');
start();
