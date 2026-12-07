'use strict';

const assert = require('node:assert');
const {
  buildIsolatedText,
  cleanDirectWord,
  validateIsolatedWord,
} = require('../src/isolated-word.cjs');

const sampleRate = 24000;

function silence(milliseconds) {
  return new Float32Array(Math.round(sampleRate * milliseconds / 1000));
}

function tone(milliseconds, frequency, amplitude = 0.32) {
  const length = Math.round(sampleRate * milliseconds / 1000);
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const phase = 2 * Math.PI * frequency * index / sampleRate;
    const envelope = Math.sin(Math.PI * index / Math.max(1, length - 1));
    output[index] = amplitude * Math.sin(phase) * envelope;
  }
  return output;
}

function concatenate(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

assert.equal(validateIsolatedWord('friendship'), 'friendship');
assert.equal(validateIsolatedWord("teacher's"), "teacher's");
assert.equal(buildIsolatedText('book'), 'Book.');
assert.throws(() => validateIsolatedWord('common noun'));
assert.throws(() => validateIsolatedWord('word.'));

const detachedPresound = concatenate([
  silence(60),
  tone(70, 440, 0.04),
  silence(35),
  tone(360, 190),
  silence(100),
  tone(25, 610, 0.025),
  silence(80),
]);
const cleanedDetached = cleanDirectWord(detachedPresound, sampleRate, 'team');
assert(cleanedDetached.metrics.detached_presound_removed);
assert(cleanedDetached.metrics.removed_leading_ms > 130);
assert(cleanedDetached.samples.length > sampleRate * 0.30);
assert(cleanedDetached.metrics.removed_trailing_ms > 150);

const connectedFricative = concatenate([
  silence(60),
  tone(110, 760, 0.035),
  tone(420, 190),
  silence(80),
]);
const cleanedConnected = cleanDirectWord(connectedFricative, sampleRate, 'friendship');
assert.equal(cleanedConnected.metrics.onset_cleanup_mode, 'connected_breath_80ms');
assert(cleanedConnected.metrics.removed_leading_ms > 80);
assert(cleanedConnected.metrics.removed_leading_ms < 140);
assert(cleanedConnected.samples.length > sampleRate * 0.45);
assert.equal(cleanedConnected.metrics.recommended_fade_in_ms, 48);



const lexicalSafeguard = cleanDirectWord(connectedFricative, sampleRate, 'its');
assert.equal(lexicalSafeguard.metrics.onset_cleanup_mode, 'lexical_safeguard_its');
assert.equal(lexicalSafeguard.metrics.recommended_fade_in_ms, 22);

const sibilantWithBreathTail = concatenate([
  silence(60),
  tone(320, 190, 0.30),
  tone(110, 6000, 0.24),
  tone(130, 180, 0.025),
  silence(70),
]);
const cleanedSibilant = cleanDirectWord(sibilantWithBreathTail, sampleRate, 'class');
assert(cleanedSibilant.metrics.sibilant_tail_cleanup);
assert(cleanedSibilant.metrics.removed_trailing_ms > 100);
assert.equal(cleanedSibilant.metrics.recommended_fade_out_ms, 24);

assert.throws(
  () => cleanDirectWord(silence(500), sampleRate, 'book'),
  /isolated_word_target_activity_not_found/,
);

console.log('Isolated-word adaptive-edge cleanup test passed.');
