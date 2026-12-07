'use strict';

const assert = require('node:assert');
const { resolveSynthesisVoice } = require('../src/tts-core.cjs');

const they = resolveSynthesisVoice({ voice: 'isabella', mode: 'isolated_word', text: 'they' });
assert.deepEqual(they, {
  requestedVoice: 'isabella',
  actualVoice: 'lewis',
  fallbackReason: 'isabella_isolated_word_stable_trailing_breath',
});

const its = resolveSynthesisVoice({ voice: 'isabella', mode: 'isolated_word', text: 'Its' });
assert.deepEqual(its, {
  requestedVoice: 'isabella',
  actualVoice: 'lewis',
  fallbackReason: 'isabella_isolated_word_stable_onset_artifact',
});

assert.deepEqual(
  resolveSynthesisVoice({ voice: 'isabella', mode: 'normal', text: 'they' }),
  { requestedVoice: 'isabella', actualVoice: 'isabella', fallbackReason: null },
);
assert.deepEqual(
  resolveSynthesisVoice({ voice: 'lewis', mode: 'isolated_word', text: 'they' }),
  { requestedVoice: 'lewis', actualVoice: 'lewis', fallbackReason: null },
);
assert.deepEqual(
  resolveSynthesisVoice({ voice: 'isabella', mode: 'isolated_word', text: 'we' }),
  { requestedVoice: 'isabella', actualVoice: 'isabella', fallbackReason: null },
);

console.log('Voice fallback policy test passed.');
