#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const ttsCore = require('./tts-core.cjs');

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!['--manifest', '--output'].includes(key)) throw new Error(`Unknown argument: ${key}`);
    args[key.slice(2)] = argv[++index];
  }
  if (!args.manifest || !args.output) throw new Error('Batch worker requires --manifest and --output');
  return args;
}

try {
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  ttsCore.generateBatch(manifest, args.output);
} catch (error) {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
}
