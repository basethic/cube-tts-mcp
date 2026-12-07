import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const root = process.argv[2];
if (!root) throw new Error('Supply generated audio directory');
const report = JSON.parse(fs.readFileSync(path.join(root, 'tts-generation-report.json'), 'utf8'));
assert.equal(report.status, 'technical_generation_complete');
for (const item of report.items) {
  const wav = fs.readFileSync(path.join(root, item.filename));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(createHash('sha256').update(wav).digest('hex'), item.sha256);
  assert.equal(item.clipped_samples, 0);
}
for (const voice of ['emma', 'isabella', 'george', 'lewis']) {
  const item = report.items.find(x => x.id === voice + '-word');
  assert(item, 'missing isolated socks sample: ' + voice);
  assert.equal(item.lexical_preservation_guard, 'lexical_sibilant_onset');
  assert.equal(item.sibilant_tail_cleanup, false);
  assert(item.cleaned_duration_seconds >= 0.40, voice + ': suspected truncated word');
  assert(item.cleaned_duration_seconds / item.source_duration_seconds >= 0.35, voice + ': too much signal discarded');
  console.log(voice + ' socks: source ' + item.source_duration_seconds + 's, preserved ' + item.cleaned_duration_seconds + 's');
}
console.log('WAV, hashes and preservation guards passed. Human pronunciation QA is still required.');
