import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const JSON_ARTIFACTS = new Set([
  'tts-generation-report.json',
  'tts-manifest.json',
]);

export class ArtifactError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ArtifactError';
    this.code = code;
  }
}

export function validArtifactJobId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]+$/.test(value);
}

export function validArtifactFilename(value) {
  if (typeof value !== 'string') return false;
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*\.wav$/i.test(value) || JSON_ARTIFACTS.has(value);
}

export function artifactMimeType(filename) {
  if (/\.wav$/i.test(filename)) return 'audio/wav';
  if (JSON_ARTIFACTS.has(filename)) return 'application/json';
  return 'application/octet-stream';
}

export function artifactResourceUri(jobId, filename) {
  return `cube-tts://jobs/${encodeURIComponent(jobId)}/${encodeURIComponent(filename)}`;
}

export function readJobArtifact(jobsRoot, jobId, filename, maximumBytes) {
  if (!validArtifactJobId(jobId)) {
    throw new ArtifactError('invalid_job_id', 'Invalid job ID');
  }
  if (!validArtifactFilename(filename)) {
    throw new ArtifactError('invalid_artifact', 'Only generated WAV, manifest and QA report artifacts are available');
  }
  if (!Number.isInteger(maximumBytes) || maximumBytes < 1) {
    throw new ArtifactError('invalid_limit', 'Artifact size limit is invalid');
  }

  const resolvedRoot = path.resolve(jobsRoot);
  const jobDirectory = path.resolve(resolvedRoot, jobId);
  if (path.dirname(jobDirectory) !== resolvedRoot) {
    throw new ArtifactError('invalid_job_id', 'Invalid job ID');
  }
  if (!fs.existsSync(jobDirectory)) {
    throw new ArtifactError('not_found', 'Job directory was not found');
  }
  const jobStat = fs.lstatSync(jobDirectory);
  if (!jobStat.isDirectory() || jobStat.isSymbolicLink()) {
    throw new ArtifactError('invalid_job_directory', 'Job directory is not a regular directory');
  }

  const target = path.resolve(jobDirectory, filename);
  if (path.dirname(target) !== jobDirectory || !fs.existsSync(target)) {
    throw new ArtifactError('not_found', 'Artifact was not found');
  }
  const fileStat = fs.lstatSync(target);
  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new ArtifactError('invalid_artifact', 'Artifact is not a regular file');
  }
  if (fileStat.size > maximumBytes) {
    throw new ArtifactError(
      'too_large',
      `Artifact is ${fileStat.size} bytes; configured MCP limit is ${maximumBytes} bytes`,
    );
  }

  const bytes = fs.readFileSync(target);
  return {
    bytes,
    filename,
    mimeType: artifactMimeType(filename),
    resourceUri: artifactResourceUri(jobId, filename),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
  };
}
