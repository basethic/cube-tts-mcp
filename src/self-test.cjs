'use strict';

const assert = require('node:assert');
const { resolveSynthesisVoice, validateManifest } = require('./tts-core.cjs');

const valid = validateManifest({
  voice: 'george',
  items: [{ id: 'hello-01', filename: 'hello-01.wav', text: 'Hello!' }],
});
assert.equal(valid.items.length, 1);
assert.equal(valid.items[0].voice, 'george');
const female = validateManifest({
  voice: 'emma',
  items: [{ id: 'hello-02', filename: 'hello-02.wav', text: 'Hello!' }],
});
assert.equal(female.items[0].voice, 'emma');
const isolated = validateManifest({
  voice: 'isabella',
  leading_padding_ms: 120,
  trailing_padding_ms: 350,
  items: [{ id: 'book-01', filename: 'book-01.wav', text: 'book', mode: 'isolated_word' }],
});
assert.equal(isolated.items[0].mode, 'isolated_word');
assert.equal(isolated.items[0].leadingPaddingMs, 60);
assert.equal(isolated.items[0].trailingPaddingMs, 160);
const fallbackThey = resolveSynthesisVoice({ voice: 'isabella', mode: 'isolated_word', text: 'they' });
assert.equal(fallbackThey.requestedVoice, 'isabella');
assert.equal(fallbackThey.actualVoice, 'lewis');
assert.equal(fallbackThey.fallbackReason, 'isabella_isolated_word_stable_trailing_breath');
const fallbackIts = resolveSynthesisVoice({ voice: 'isabella', mode: 'isolated_word', text: 'its' });
assert.equal(fallbackIts.actualVoice, 'lewis');
assert.equal(fallbackIts.fallbackReason, 'isabella_isolated_word_stable_onset_artifact');
assert.equal(resolveSynthesisVoice({ voice: 'isabella', mode: 'normal', text: 'they' }).actualVoice, 'isabella');
assert.equal(resolveSynthesisVoice({ voice: 'george', mode: 'isolated_word', text: 'they' }).actualVoice, 'george');

assert.throws(() => validateManifest({
  voice: 'isabella',
  items: [{ id: 'bad-phrase', filename: 'bad-phrase.wav', text: 'common noun', mode: 'isolated_word' }],
}));
assert.throws(() => validateManifest({ voice: 'george', items: [{ id: '../bad', filename: '../bad.wav', text: 'No.' }] }));
assert.throws(() => validateManifest({ voice: 'unknown', items: [{ id: 'x', filename: 'x.wav', text: 'No.' }] }));
console.log('Self-test passed.');
