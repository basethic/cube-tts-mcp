#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  buildIsolatedText,
  cleanDirectWord,
  validateIsolatedWord,
} = require('./isolated-word.cjs');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!['--request', '--output', '--result'].includes(key)) throw new Error(`Unknown argument: ${key}`);
    args[key.slice(2)] = argv[++index];
  }
  if (!args.request || !args.output || !args.result) throw new Error('Worker requires --request, --output, and --result');
  return args;
}

function runtimePaths() {
  const sherpaDir = path.join(ROOT, 'node_modules', 'sherpa-onnx');
  const modelDir = path.resolve(process.env.CUBE_TTS_MODEL_DIR || path.join(ROOT, 'models', 'kokoro-int8-en-v0_19'));
  const runtime = {
    sherpaDir,
    modelPath: path.join(modelDir, 'model.int8.onnx'),
    voicesPath: path.join(modelDir, 'voices.bin'),
    tokensPath: path.join(modelDir, 'tokens.txt'),
    dataDir: path.join(modelDir, 'espeak-ng-data'),
  };
  for (const entry of [
    path.join(sherpaDir, 'index.js'),
    path.join(sherpaDir, 'sherpa-onnx-wasm-nodejs.wasm'),
    runtime.modelPath,
    runtime.voicesPath,
    runtime.tokensPath,
    runtime.dataDir,
  ]) {
    if (!fs.existsSync(entry)) throw new Error(`Missing local runtime component: ${entry}. Install the documented model assets and dependencies first.`);
  }
  return runtime;
}

function processSamples(source, sampleRate, leadingMs, trailingMs, targetDbfs, fadeInMs = 10, fadeOutMs = fadeInMs) {
  if (!(source instanceof Float32Array) || source.length === 0) throw new Error('TTS returned no audio samples');
  let sourcePeak = 0;
  for (const sample of source) sourcePeak = Math.max(sourcePeak, Math.abs(sample));
  if (sourcePeak < 0.0001) throw new Error('TTS returned silent audio');
  const targetPeak = 10 ** (targetDbfs / 20);
  const gain = Math.min(targetPeak / sourcePeak, 3.0);
  const fadeInSamples = Math.min(Math.round(sampleRate * fadeInMs / 1000), Math.floor(source.length / 2));
  const fadeOutSamples = Math.min(Math.round(sampleRate * fadeOutMs / 1000), Math.floor(source.length / 2));
  const leading = Math.round(sampleRate * leadingMs / 1000);
  const trailing = Math.round(sampleRate * trailingMs / 1000);
  const output = new Float32Array(leading + source.length + trailing);
  for (let index = 0; index < source.length; index += 1) {
    let envelope = 1;
    if (index < fadeInSamples) envelope = index / Math.max(1, fadeInSamples);
    if (index >= source.length - fadeOutSamples) {
      envelope = Math.min(envelope, (source.length - 1 - index) / Math.max(1, fadeOutSamples));
    }
    output[leading + index] = Math.max(-1, Math.min(1, source[index] * gain * Math.max(0, envelope)));
  }
  return output;
}

function analyse(samples) {
  let peak = 0;
  let sumSquares = 0;
  let clippedSamples = 0;
  for (const sample of samples) {
    const absolute = Math.abs(sample);
    peak = Math.max(peak, absolute);
    sumSquares += sample * sample;
    if (absolute >= 0.9999) clippedSamples += 1;
  }
  return {
    peakDbfs: peak > 0 ? 20 * Math.log10(peak) : null,
    rms: Math.sqrt(sumSquares / samples.length),
    clippedSamples,
  };
}

function encodeWav(samples, sampleRate) {
  const dataSize = samples.length * 2;
  const output = Buffer.alloc(44 + dataSize);
  output.write('RIFF', 0);
  output.writeUInt32LE(36 + dataSize, 4);
  output.write('WAVE', 8);
  output.write('fmt ', 12);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(1, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(sampleRate * 2, 28);
  output.writeUInt16LE(2, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    output.writeInt16LE(Math.round(value < 0 ? value * 32768 : value * 32767), 44 + index * 2);
  }
  return output;
}

try {
  const args = parseArgs(process.argv.slice(2));
  const request = JSON.parse(fs.readFileSync(args.request, 'utf8'));
  const runtime = runtimePaths();
  const sherpa = require(runtime.sherpaDir);
  const originalLog = console.log;
  console.log = () => {};
  let tts;
  try {
    tts = sherpa.createOfflineTts({
      offlineTtsModelConfig: {
        offlineTtsKokoroModelConfig: {
          model: runtime.modelPath,
          voices: runtime.voicesPath,
          tokens: runtime.tokensPath,
          dataDir: runtime.dataDir,
          lengthScale: 1.0,
        },
        numThreads: 1,
        debug: 0,
        provider: 'cpu',
      },
      maxNumSentences: 1,
    });
  } finally {
    console.log = originalLog;
  }
  try {
    const mode = request.mode || 'normal';
    const requestedText = String(request.text || '').trim();
    const synthesisText = mode === 'isolated_word'
      ? buildIsolatedText(validateIsolatedWord(requestedText))
      : requestedText;
    const raw = tts.generate({ text: synthesisText, sid: request.speakerId, speed: request.speed });
    const sampleRate = raw.sampleRate || 24000;
    if (sampleRate !== 24000) throw new Error(`Unexpected sample rate: ${sampleRate}`);
    let source = raw.samples;
    let isolatedWordMetrics = null;
    if (mode === 'isolated_word') {
      const isolated = cleanDirectWord(source, sampleRate, requestedText);
      source = isolated.samples;
      isolatedWordMetrics = {
        requested_text: requestedText,
        ...isolated.metrics,
        leading_zero_ms: request.leadingPaddingMs,
        trailing_zero_ms: request.trailingPaddingMs,
      };
    }
    const isolatedFadeInMs = isolatedWordMetrics?.recommended_fade_in_ms ?? 22;
    const isolatedFadeOutMs = isolatedWordMetrics?.recommended_fade_out_ms ?? 22;
    const samples = processSamples(
      source,
      sampleRate,
      request.leadingPaddingMs,
      request.trailingPaddingMs,
      request.targetPeakDbfs,
      mode === 'isolated_word' ? isolatedFadeInMs : 10,
      mode === 'isolated_word' ? isolatedFadeOutMs : 10,
    );
    const metrics = analyse(samples);
    if (metrics.clippedSamples > 0) throw new Error('Clipping detected');
    fs.writeFileSync(args.output, encodeWav(samples, sampleRate), { flag: 'wx' });
    fs.writeFileSync(
      args.result,
      `${JSON.stringify({
        sample_rate_hz: sampleRate,
        duration_seconds: Number((samples.length / sampleRate).toFixed(3)),
        peak_dbfs: metrics.peakDbfs === null ? null : Number(metrics.peakDbfs.toFixed(3)),
        rms: Number(metrics.rms.toFixed(6)),
        clipped_samples: metrics.clippedSamples,
        isolated_word: isolatedWordMetrics,
      }, null, 2)}\n`,
      'utf8',
    );
  } finally {
    if (tts && typeof tts.free === 'function') tts.free();
  }
} catch (error) {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
}
