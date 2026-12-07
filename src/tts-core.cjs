'use strict';

const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { validateIsolatedWord } = require('./isolated-word.cjs');

const ROOT = path.resolve(__dirname, '..');
const VOICES = Object.freeze({
  emma: { sid: 7, label: 'Emma', locale: 'en-GB', gender: 'female' },
  isabella: { sid: 8, label: 'Isabella', locale: 'en-GB', gender: 'female' },
  george: { sid: 9, label: 'George', locale: 'en-GB', gender: 'male' },
  lewis: { sid: 10, label: 'Lewis', locale: 'en-GB', gender: 'male' },
});

const ISOLATED_VOICE_FALLBACKS = Object.freeze({
  isabella: Object.freeze({
    they: Object.freeze({
      voice: 'lewis',
      reason: 'isabella_isolated_word_stable_trailing_breath',
    }),
    its: Object.freeze({
      voice: 'lewis',
      reason: 'isabella_isolated_word_stable_onset_artifact',
    }),
  }),
});

function resolveSynthesisVoice(item) {
  const requestedVoice = item.voice;
  if (item.mode !== 'isolated_word') {
    return { requestedVoice, actualVoice: requestedVoice, fallbackReason: null };
  }
  const word = String(item.text || '').trim().toLowerCase();
  const fallback = ISOLATED_VOICE_FALLBACKS[requestedVoice]?.[word];
  if (!fallback) {
    return { requestedVoice, actualVoice: requestedVoice, fallbackReason: null };
  }
  return {
    requestedVoice,
    actualVoice: fallback.voice,
    fallbackReason: fallback.reason,
  };
}

function inRange(value, fallback, minimum, maximum, label) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${label} must be between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function validateManifest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Manifest root must be an object');
  }
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
    throw new Error('Manifest items must contain 1-100 entries');
  }

  const defaults = {
    voice: String(input.voice || ''),
    speed: inRange(input.speed, 0.95, 0.75, 1.25, 'speed'),
    leadingPaddingMs: inRange(input.leading_padding_ms, 120, 0, 1000, 'leading_padding_ms'),
    trailingPaddingMs: inRange(input.trailing_padding_ms, 350, 0, 1500, 'trailing_padding_ms'),
    targetPeakDbfs: inRange(input.target_peak_dbfs, -3, -12, -1, 'target_peak_dbfs'),
  };
  if (!VOICES[defaults.voice]) throw new Error('voice must be emma, isabella, george, or lewis');

  const ids = new Set();
  const filenames = new Set();
  let totalCharacters = 0;
  const items = input.items.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`items[${index}] must be an object`);
    }
    const id = String(item.id || '');
    const filename = String(item.filename || '');
    const text = String(item.text || '').trim();
    const voice = item.voice === undefined ? defaults.voice : String(item.voice);
    const mode = item.mode === undefined ? 'normal' : String(item.mode);
    if (id.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id)) throw new Error(`Invalid id at items[${index}]`);
    if (ids.has(id)) throw new Error(`Duplicate item id: ${id}`);
    ids.add(id);
    if (filename.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.wav$/i.test(filename) || path.basename(filename) !== filename) {
      throw new Error(`Invalid WAV filename at items[${index}]`);
    }
    if (filenames.has(filename.toLowerCase())) throw new Error(`Duplicate filename: ${filename}`);
    filenames.add(filename.toLowerCase());
    if (text.length < 1 || text.length > 500) throw new Error(`Text for ${id} must contain 1-500 characters`);
    if (!['normal', 'isolated_word'].includes(mode)) throw new Error(`mode for ${id} must be normal or isolated_word`);
    if (mode === 'isolated_word') validateIsolatedWord(text);
    totalCharacters += text.length;
    if (totalCharacters > 20000) throw new Error('Manifest text exceeds 20,000 characters');
    if (!VOICES[voice]) throw new Error(`Voice for ${id} must be emma, isabella, george, or lewis`);
    return {
      id,
      filename,
      text,
      mode,
      voice,
      speed: inRange(item.speed, defaults.speed, 0.75, 1.25, `speed for ${id}`),
      leadingPaddingMs: inRange(
        item.leading_padding_ms,
        mode === 'isolated_word' ? 60 : defaults.leadingPaddingMs,
        0,
        1000,
        `leading_padding_ms for ${id}`,
      ),
      trailingPaddingMs: inRange(
        item.trailing_padding_ms,
        mode === 'isolated_word' ? 160 : defaults.trailingPaddingMs,
        0,
        1500,
        `trailing_padding_ms for ${id}`,
      ),
      targetPeakDbfs: defaults.targetPeakDbfs,
    };
  });
  return { version: String(input.version || '1.0'), items };
}

function sentenceType(text) {
  if (text.endsWith('?')) return 'question';
  if (text.endsWith('!')) return 'exclamation';
  if (text.endsWith('.')) return 'statement';
  return 'unmarked';
}

function writeJson(filename, value) {
  const temporary = `${filename}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, filename);
}

function generateBatch(inputManifest, outputDir) {
  const manifest = validateManifest(inputManifest);
  const resolvedOutput = path.resolve(outputDir);
  if (fs.existsSync(resolvedOutput) && fs.readdirSync(resolvedOutput).length > 0) {
    throw new Error(`Output directory is not empty: ${resolvedOutput}`);
  }
  fs.mkdirSync(resolvedOutput, { recursive: true });
  const reportPath = path.join(resolvedOutput, 'tts-generation-report.json');
  const manifestPath = path.join(resolvedOutput, 'tts-manifest.json');
  writeJson(manifestPath, inputManifest);

  const report = {
    schema_version: '1.0',
    generator: 'cube-local-tts-generator',
    generator_version: '0.5.8',
    engine: 'Kokoro kokoro-en-v0_19 int8 via sherpa-onnx 1.10.42',
    generated_at: new Date().toISOString(),
    output_dir: resolvedOutput,
    status: 'in_progress',
    human_listening_required: true,
    items: [],
  };
  writeJson(reportPath, report);

  for (const item of manifest.items) {
      const voiceResolution = resolveSynthesisVoice(item);
      const target = path.join(resolvedOutput, item.filename);
      const requestPath = path.join(resolvedOutput, `.worker-${item.id}-${process.pid}.json`);
      const resultPath = path.join(resolvedOutput, `.worker-result-${item.id}-${process.pid}.json`);
      writeJson(requestPath, {
        ...item,
        requestedVoice: voiceResolution.requestedVoice,
        actualVoice: voiceResolution.actualVoice,
        fallbackReason: voiceResolution.fallbackReason,
        speakerId: VOICES[voiceResolution.actualVoice].sid,
      });
      const worker = childProcess.spawnSync(
        process.execPath,
        [path.join(ROOT, 'src', 'tts-worker.cjs'), '--request', requestPath, '--output', target, '--result', resultPath],
        { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 120000, killSignal: 'SIGKILL' },
      );
      try {
        if (worker.error) throw worker.error;
        if (worker.status !== 0) {
          throw new Error(`Worker failed for ${item.id}: ${(worker.stderr || worker.stdout || '').trim()}`);
        }
        const metrics = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
        const wav = fs.readFileSync(target);
      report.items.push({
        id: item.id,
        filename: item.filename,
        text: item.text,
        mode: item.mode,
        sentence_type: item.mode === 'isolated_word' ? 'isolated_word' : sentenceType(item.text),
        punctuation_warning: item.mode === 'normal' && sentenceType(item.text) === 'unmarked',
        voice: voiceResolution.actualVoice,
        voice_label: VOICES[voiceResolution.actualVoice].label,
        requested_voice: voiceResolution.requestedVoice,
        requested_voice_label: VOICES[voiceResolution.requestedVoice].label,
        actual_voice: voiceResolution.actualVoice,
        actual_voice_label: VOICES[voiceResolution.actualVoice].label,
        voice_fallback_applied: voiceResolution.actualVoice !== voiceResolution.requestedVoice,
        fallback_reason: voiceResolution.fallbackReason,
        speed: item.speed,
        sample_rate_hz: metrics.sample_rate_hz,
        channels: 1,
        sample_format: 'PCM16',
        leading_padding_ms: item.leadingPaddingMs,
        trailing_padding_ms: item.trailingPaddingMs,
        duration_seconds: metrics.duration_seconds,
        peak_dbfs: metrics.peak_dbfs,
        rms: metrics.rms,
        clipped_samples: metrics.clipped_samples,
        ...(metrics.isolated_word || {}),
        sha256: crypto.createHash('sha256').update(wav).digest('hex'),
        listening_status: 'REQUIRED',
      });
      writeJson(reportPath, report);
      } finally {
        if (fs.existsSync(requestPath)) fs.unlinkSync(requestPath);
        if (fs.existsSync(resultPath)) fs.unlinkSync(resultPath);
      }
  }
  report.status = 'technical_generation_complete';
  report.completed_at = new Date().toISOString();
  writeJson(reportPath, report);
  return report;
}

module.exports = { ISOLATED_VOICE_FALLBACKS, VOICES, generateBatch, resolveSynthesisVoice, validateManifest };
