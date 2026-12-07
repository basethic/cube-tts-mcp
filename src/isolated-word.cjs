'use strict';

const WORD_PATTERN = /^[A-Za-z]+(?:[-'’][A-Za-z]+)*$/;

function validateIsolatedWord(text) {
  const word = String(text || '').trim();
  if (!WORD_PATTERN.test(word)) {
    throw new Error('isolated_word text must contain exactly one English lexical word');
  }
  return word;
}

function buildIsolatedText(word) {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}.`;
}

function frameRms(samples, sampleRate, windowMs = 8, hopMs = 2) {
  const windowSamples = Math.max(1, Math.round(sampleRate * windowMs / 1000));
  const hopSamples = Math.max(1, Math.round(sampleRate * hopMs / 1000));
  const values = [];
  const starts = [];
  for (let start = 0; start + windowSamples <= samples.length; start += hopSamples) {
    let sumSquares = 0;
    for (let index = start; index < start + windowSamples; index += 1) {
      sumSquares += samples[index] * samples[index];
    }
    values.push(Math.sqrt(sumSquares / windowSamples));
    starts.push(start);
  }
  return { values, starts, windowSamples, hopSamples, hopMs };
}

function smooth(values, radius = 1) {
  return values.map((_, index) => {
    let total = 0;
    let count = 0;
    for (let cursor = Math.max(0, index - radius); cursor <= Math.min(values.length - 1, index + radius); cursor += 1) {
      total += values[cursor];
      count += 1;
    }
    return total / count;
  });
}

function relativeDb(values) {
  const peak = Math.max(...values, 1e-9);
  return values.map((value) => 20 * Math.log10(Math.max(value, 1e-9) / peak));
}

function findFirstSustainedAbove(dbValues, thresholdDb, frameCount, from = 0) {
  for (let index = Math.max(0, from); index <= dbValues.length - frameCount; index += 1) {
    let sustained = true;
    for (let cursor = index; cursor < index + frameCount; cursor += 1) {
      if (dbValues[cursor] < thresholdDb) {
        sustained = false;
        break;
      }
    }
    if (sustained) return index;
  }
  return -1;
}

function findSilenceRunsBefore(dbValues, limit, hopMs, thresholdDb = -38, minimumMs = 18) {
  const minimumFrames = Math.max(2, Math.ceil(minimumMs / hopMs));
  const runs = [];
  let start = null;
  for (let index = 0; index <= limit; index += 1) {
    const silent = index < limit && dbValues[index] <= thresholdDb;
    if (silent && start === null) start = index;
    if ((!silent || index === limit) && start !== null) {
      const end = index - 1;
      if (end - start + 1 >= minimumFrames) {
        let minimumDb = dbValues[start];
        for (let cursor = start + 1; cursor <= end; cursor += 1) {
          minimumDb = Math.min(minimumDb, dbValues[cursor]);
        }
        runs.push({
          start,
          end,
          widthMs: (end - start + 1) * hopMs,
          minimumDb,
        });
      }
      start = null;
    }
  }
  return runs;
}

function trimExactTrailingSilence(samples, sampleRate) {
  const nearZero = 1e-5;
  let last = samples.length - 1;
  while (last >= 0 && Math.abs(samples[last]) <= nearZero) last -= 1;
  if (last < 0) throw new Error('isolated_word_target_activity_not_found');
  const guard = Math.round(sampleRate * 0.020);
  return Math.min(samples.length, last + 1 + guard);
}

function endSilenceThreshold(word) {
  if (/(?:s|x|z|f|v|th|sh|ch|ce|se)$/i.test(word)) return -34;
  if (/y$/i.test(word)) return -34;
  if (/(?:m|n|ng)$/i.test(word)) return -22;
  return -26;
}

function findFirstSilenceRunAfter(dbValues, from, hopMs, thresholdDb, minimumMs = 60) {
  const minimumFrames = Math.max(2, Math.ceil(minimumMs / hopMs));
  let start = null;
  for (let index = from; index <= dbValues.length; index += 1) {
    const silent = index < dbValues.length && dbValues[index] <= thresholdDb;
    if (silent && start === null) start = index;
    if ((!silent || index === dbValues.length) && start !== null) {
      const end = index - 1;
      if (end - start + 1 >= minimumFrames) {
        let laterActivity = false;
        for (let cursor = end + 1; cursor < dbValues.length; cursor += 1) {
          if (dbValues[cursor] > -42) {
            laterActivity = true;
            break;
          }
        }
        return {
          start,
          end,
          widthMs: (end - start + 1) * hopMs,
          thresholdDb,
          laterActivity,
        };
      }
      start = null;
    }
  }
  return null;
}

function zeroCrossingFrames(samples, sampleRate, windowMs = 12, hopMs = 4) {
  const windowSamples = Math.max(2, Math.round(sampleRate * windowMs / 1000));
  const hopSamples = Math.max(1, Math.round(sampleRate * hopMs / 1000));
  const zeroCrossingRate = [];
  const rms = [];
  const starts = [];
  for (let start = 0; start + windowSamples <= samples.length; start += hopSamples) {
    let crossings = 0;
    let sumSquares = 0;
    for (let index = start; index < start + windowSamples; index += 1) {
      sumSquares += samples[index] * samples[index];
      if (index > start && ((samples[index - 1] < 0) !== (samples[index] < 0))) crossings += 1;
    }
    zeroCrossingRate.push(crossings / Math.max(1, windowSamples - 1));
    rms.push(Math.sqrt(sumSquares / windowSamples));
    starts.push(start);
  }
  const peak = Math.max(...rms, 1e-9);
  const relativeRmsDb = rms.map((value) => 20 * Math.log10(Math.max(value, 1e-9) / peak));
  return { zeroCrossingRate, relativeRmsDb, starts, hopMs };
}

function findSibilantTailCut(samples, sampleRate, word, legacyEnd) {
  if (!/(?:s|x|z|sh|ch|ce|se)$/i.test(word)) return null;
  const framed = zeroCrossingFrames(samples, sampleRate);
  const highFrames = Math.max(2, Math.ceil(20 / framed.hopMs));
  const lowFrames = Math.max(2, Math.ceil(20 / framed.hopMs));

  let highStart = -1;
  for (let index = 0; index <= framed.zeroCrossingRate.length - highFrames; index += 1) {
    let sustained = true;
    for (let cursor = index; cursor < index + highFrames; cursor += 1) {
      if (framed.zeroCrossingRate[cursor] < 0.45 || framed.relativeRmsDb[cursor] < -24) {
        sustained = false;
        break;
      }
    }
    if (sustained) {
      highStart = index;
      break;
    }
  }
  if (highStart < 0) return null;

  let transition = -1;
  for (let index = highStart + highFrames; index <= framed.zeroCrossingRate.length - lowFrames; index += 1) {
    let sustained = true;
    for (let cursor = index; cursor < index + lowFrames; cursor += 1) {
      if (framed.zeroCrossingRate[cursor] > 0.25) {
        sustained = false;
        break;
      }
    }
    if (sustained) {
      transition = index;
      break;
    }
  }
  if (transition < 0) return null;

  const safeExtra = Math.round(sampleRate * 0.018);
  const cut = Math.min(legacyEnd, framed.starts[transition] + safeExtra);
  if (cut <= 0 || cut >= legacyEnd) return null;
  return {
    cut,
    transitionMs: Number((framed.starts[transition] / sampleRate * 1000).toFixed(1)),
  };
}

// A direct isolated-word recording already contains only the requested word.
 // When the lexical onset can resemble a final sibilant, or a proposed crop
 // would discard strong activity, keep the full non-silent recording. A little
 // residual breath is safer than silently deleting a phoneme.
function preserveSpeechEdges(source, sampleRate, word, dominantSeconds, reason) {
  let first = 0;
  while (first < source.length && Math.abs(source[first]) <= 1e-5) first += 1;
  if (first === source.length) throw new Error('isolated_word_target_activity_not_found');
  const start = Math.max(0, first - Math.round(sampleRate * 0.020));
  const end = trimExactTrailingSilence(source, sampleRate);
  const duration = (end - start) / sampleRate;
  if (duration < 0.10 || duration > 5.0) {
    throw new Error('isolated_word_preserved_duration_invalid');
  }
  return {
    samples: source.slice(start, end),
    metrics: {
      source_duration_seconds: Number((source.length / sampleRate).toFixed(3)),
      cleaned_duration_seconds: Number(duration.toFixed(3)),
      removed_leading_ms: Number((start / sampleRate * 1000).toFixed(1)),
      removed_trailing_ms: Number(((source.length - end) / sampleRate * 1000).toFixed(1)),
      dominant_activity_seconds: dominantSeconds,
      detached_presound_removed: false,
      selected_gap_ms: 0,
      selected_gap_db: null,
      onset_cleanup_mode: reason,
      detached_postsound_removed: false,
      ending_silence_ms: 0,
      ending_silence_threshold_db: null,
      sibilant_tail_cleanup: false,
      sibilant_transition_ms: null,
      recommended_fade_in_ms: 8,
      recommended_fade_out_ms: 8,
      synthesis_text: buildIsolatedText(word),
      algorithm: 'conservative_speech_edges_v1',
      lexical_preservation_guard: reason,
    },
  };
}

function cleanDirectWord(source, sampleRate, requestedWord) {
  if (!(source instanceof Float32Array) || source.length === 0) {
    throw new Error('isolated_word_source_audio_missing');
  }
  const word = validateIsolatedWord(requestedWord);
  const framed = frameRms(source, sampleRate);
  if (framed.values.length < 30) throw new Error('isolated_word_source_audio_too_short');
  if (Math.max(...framed.values) < 1e-7) throw new Error('isolated_word_target_activity_not_found');
  const dbValues = relativeDb(smooth(framed.values, 1));

  const dominantFrames = Math.max(2, Math.ceil(12 / framed.hopMs));
  const dominant = findFirstSustainedAbove(dbValues, -16, dominantFrames);
  if (dominant < 0) throw new Error('isolated_word_dominant_activity_not_found');
  const dominantSeconds = Number((framed.starts[dominant] / sampleRate).toFixed(4));
  // Includes socks, six, star, snow, zoo and soft-c words. Never interpret
  // their initial frication as a final consonant or an expendable pre-sound.
  if (/^(?:s|z|x|c[eiy])/i.test(word)) {
    return preserveSpeechEdges(source, sampleRate, word, dominantSeconds, 'lexical_sibilant_onset');
  }

  const silenceRuns = findSilenceRunsBefore(dbValues, dominant, framed.hopMs);
  const lastGap = silenceRuns.length > 0 ? silenceRuns[silenceRuns.length - 1] : null;
  // A very short initial quiet ramp is not a reliable separator: Isabella often
  // emits a connected breath immediately before the lexical onset. A meaningful
  // gap must either be internal or be at least 80 ms wide.
  const meaningfulGaps = silenceRuns.filter((run) => run.start > 0 || run.widthMs >= 80);
  const selectedGap = meaningfulGaps.length > 0 ? meaningfulGaps[meaningfulGaps.length - 1] : null;

  const weakActivity = findFirstSustainedAbove(dbValues, -42, Math.max(2, Math.ceil(8 / framed.hopMs)));
  const legacyStartFrame = lastGap
    ? Math.min(framed.starts.length - 1, lastGap.end + 1)
    : Math.max(0, weakActivity);
  const guardBefore = Math.round(sampleRate * 0.003);
  const legacyStart = Math.max(0, framed.starts[legacyStartFrame] - guardBefore);

  const anchor = findFirstSustainedAbove(dbValues, -12, dominantFrames);
  let start;
  let onsetMode;
  if (selectedGap) {
    const frame = Math.min(framed.starts.length - 1, selectedGap.end + 1);
    start = Math.max(0, framed.starts[frame] - guardBefore);
    onsetMode = 'meaningful_gap';
  } else if (/^its$/i.test(word)) {
    // Human regression QA showed that the adaptive onset can make Kokoro's
    // Isabella rendering of "its" sound like "inits". Preserve the lexical
    // onset and let the independently validated sibilant-tail cleanup handle
    // the final artefact instead.
    start = legacyStart;
    onsetMode = 'lexical_safeguard_its';
  } else {
    const lexicalAnchor = anchor >= 0 ? anchor : dominant;
    const adaptiveFrame = Math.max(0, lexicalAnchor - Math.ceil(80 / framed.hopMs));
    const adaptiveStart = Math.max(0, framed.starts[adaptiveFrame] - guardBefore);
    start = Math.max(legacyStart, adaptiveStart);
    onsetMode = 'connected_breath_80ms';
  }

  const endSearchFrom = Math.min(dbValues.length - 1, dominant + Math.ceil(100 / framed.hopMs));
  const endingSilence = findFirstSilenceRunAfter(
    dbValues,
    endSearchFrom,
    framed.hopMs,
    endSilenceThreshold(word),
  );
  const endGuardMs = /y$/i.test(word) ? 0.028 : 0.010;
  const endGuard = Math.round(sampleRate * endGuardMs);
  const legacyEnd = endingSilence
    ? Math.min(source.length, framed.starts[endingSilence.start] + endGuard)
    : trimExactTrailingSilence(source, sampleRate);

  const tail = findSibilantTailCut(source, sampleRate, word, legacyEnd);
  const end = tail ? tail.cut : legacyEnd;
  // Do not crop through strong sustained activity outside the proposed
  // boundaries. This also covers non-sibilant words with internal pauses.
  const strongFrames = Math.ceil(32 / framed.hopMs);
  const laterFrame = framed.starts.findIndex((sample) => sample >= end + Math.round(sampleRate * 0.020));
  const laterStrong = laterFrame >= 0
    && findFirstSustainedAbove(dbValues, -14, strongFrames, laterFrame) >= 0;
  const earlierFrames = framed.starts.filter((sample) => sample + framed.windowSamples < start - Math.round(sampleRate * 0.020)).length;
  const earlierStrong = earlierFrames >= strongFrames
    && findFirstSustainedAbove(dbValues.slice(0, earlierFrames), -14, strongFrames) >= 0;
  if (end <= start || laterStrong || earlierStrong) {
    return preserveSpeechEdges(source, sampleRate, word, dominantSeconds, 'strong_activity_preservation');
  }

  const cleaned = source.slice(start, end);
  const durationSeconds = cleaned.length / sampleRate;
  if (durationSeconds < 0.10 || durationSeconds > 3.0) {
    throw new Error('isolated_word_extracted_duration_invalid');
  }

  const fadeInMs = selectedGap ? 22 : (onsetMode === 'lexical_safeguard_its' ? 22 : 48);
  const fadeOutMs = tail ? 24 : 22;

  return {
    samples: cleaned,
    metrics: {
      source_duration_seconds: Number((source.length / sampleRate).toFixed(3)),
      cleaned_duration_seconds: Number(durationSeconds.toFixed(3)),
      removed_leading_ms: Number((start / sampleRate * 1000).toFixed(1)),
      removed_trailing_ms: Number(((source.length - end) / sampleRate * 1000).toFixed(1)),
      dominant_activity_seconds: Number((framed.starts[dominant] / sampleRate).toFixed(4)),
      detached_presound_removed: Boolean(selectedGap && selectedGap.start > 0),
      selected_gap_ms: selectedGap ? Number(selectedGap.widthMs.toFixed(1)) : 0,
      selected_gap_db: selectedGap ? Number(selectedGap.minimumDb.toFixed(2)) : null,
      onset_cleanup_mode: onsetMode,
      detached_postsound_removed: Boolean(endingSilence && endingSilence.laterActivity),
      ending_silence_ms: endingSilence ? Number(endingSilence.widthMs.toFixed(1)) : 0,
      ending_silence_threshold_db: endingSilence ? endingSilence.thresholdDb : null,
      sibilant_tail_cleanup: Boolean(tail),
      sibilant_transition_ms: tail ? tail.transitionMs : null,
      recommended_fade_in_ms: fadeInMs,
      recommended_fade_out_ms: fadeOutMs,
      synthesis_text: buildIsolatedText(word),
      algorithm: 'adaptive_onset_v9_lexical_preservation',
    },
  };
}

module.exports = {
  buildIsolatedText,
  cleanDirectWord,
  validateIsolatedWord,
};
