import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ArtifactError,
  artifactMimeType,
  artifactResourceUri,
  readJobArtifact,
  validArtifactFilename,
  validArtifactJobId,
} from '../src/artifacts.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cube-tts-artifacts-'));
const jobId = '2026-08-11T07-43-30-814Z-8c56806f';
const jobDirectory = path.join(root, jobId);
fs.mkdirSync(jobDirectory);
const wavBytes = Buffer.from('RIFF-test-WAVE');
fs.writeFileSync(path.join(jobDirectory, 'lesson-001.wav'), wavBytes);
fs.writeFileSync(path.join(jobDirectory, 'tts-generation-report.json'), '{"status":"ok"}\n');
fs.writeFileSync(path.join(jobDirectory, 'private.txt'), 'must not be readable');

assert.equal(validArtifactJobId(jobId), true);
assert.equal(validArtifactJobId('../bad'), false);
assert.equal(validArtifactFilename('lesson-001.wav'), true);
assert.equal(validArtifactFilename('tts-manifest.json'), true);
assert.equal(validArtifactFilename('private.txt'), false);
assert.equal(validArtifactFilename('../lesson.wav'), false);
assert.equal(artifactMimeType('lesson-001.wav'), 'audio/wav');
assert.equal(artifactMimeType('tts-generation-report.json'), 'application/json');
assert.equal(
  artifactResourceUri(jobId, 'lesson-001.wav'),
  `cube-tts://jobs/${jobId}/lesson-001.wav`,
);

const artifact = readJobArtifact(root, jobId, 'lesson-001.wav', 1024);
assert.deepEqual(artifact.bytes, wavBytes);
assert.equal(artifact.sizeBytes, wavBytes.length);
assert.equal(artifact.mimeType, 'audio/wav');
assert.equal(artifact.sha256, createHash('sha256').update(wavBytes).digest('hex'));

assert.throws(
  () => readJobArtifact(root, jobId, 'private.txt', 1024),
  (error) => error instanceof ArtifactError && error.code === 'invalid_artifact',
);
assert.throws(
  () => readJobArtifact(root, jobId, 'lesson-001.wav', 2),
  (error) => error instanceof ArtifactError && error.code === 'too_large',
);
assert.throws(
  () => readJobArtifact(root, 'missing-job', 'lesson-001.wav', 1024),
  (error) => error instanceof ArtifactError && error.code === 'not_found',
);

const linkedJob = path.join(root, 'linked-job');
try {
  fs.symlinkSync(jobDirectory, linkedJob, 'dir');
  assert.throws(
    () => readJobArtifact(root, 'linked-job', 'lesson-001.wav', 1024),
    (error) => error instanceof ArtifactError && error.code === 'invalid_job_directory',
  );
} catch (error) {
  if (error?.code !== 'EPERM') throw error;
}

console.log('Artifact transport tests passed.');
