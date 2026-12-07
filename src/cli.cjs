#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { generateBatch } = require('./tts-core.cjs');

function usage() {
  console.log('Usage: node src/cli.cjs --manifest FILE --output-dir DIRECTORY');
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--manifest' || argv[i] === '--output-dir') {
      args[argv[i].slice(2)] = argv[++i];
    } else if (argv[i] === '--help' || argv[i] === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return args;
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    process.exit(0);
  }
  if (!args.manifest || !args['output-dir']) throw new Error('--manifest and --output-dir are required');
  const manifestPath = path.resolve(args.manifest);
  const outputDir = path.resolve(args['output-dir']);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const report = generateBatch(manifest, outputDir);
  console.log(JSON.stringify({ status: report.status, files: report.items.length, output_dir: outputDir }, null, 2));
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exit(1);
}
