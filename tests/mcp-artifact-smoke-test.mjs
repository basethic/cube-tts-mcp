import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const base = (process.env.CUBE_TTS_TEST_BASE_URL || '').replace(/\/$/, '');
const token = process.env.CUBE_TTS_TEST_TOKEN || '';
const jobsRoot = process.env.CUBE_TTS_TEST_JOBS_DIR || '';
if (!base || !token || !jobsRoot) {
  throw new Error('CUBE_TTS_TEST_BASE_URL, CUBE_TTS_TEST_TOKEN and CUBE_TTS_TEST_JOBS_DIR are required');
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 500)}`); }
  assert(response.ok, `${url} returned ${response.status}: ${text.slice(0, 500)}`);
  return { response, data };
}

const jobId = 'artifact-smoke-job';
const filename = 'artifact-smoke.wav';
const wavBytes = Buffer.from('RIFF\u0004\u0000\u0000\u0000WAVE', 'binary');
const reportText = '{"status":"technical_generation_complete","items":[]}\n';
fs.mkdirSync(path.join(jobsRoot, '.status'), { recursive: true });
fs.mkdirSync(path.join(jobsRoot, jobId), { recursive: true });
fs.writeFileSync(path.join(jobsRoot, jobId, filename), wavBytes);
fs.writeFileSync(path.join(jobsRoot, jobId, 'tts-generation-report.json'), reportText);
fs.writeFileSync(path.join(jobsRoot, jobId, 'tts-manifest.json'), '{"items":[]}\n');
fs.writeFileSync(
  path.join(jobsRoot, '.status', `${jobId}.json`),
  `${JSON.stringify({ job_id: jobId, status: 'technical_generation_complete', human_listening_required: true })}\n`,
);

const initialize = await jsonRequest(`${base}/mcp`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'cube-artifact-smoke-test', version: '1.0.0' },
    },
  }),
});
const sessionId = initialize.response.headers.get('mcp-session-id');
assert(sessionId, 'MCP session ID is missing');
const headers = {
  authorization: `Bearer ${token}`,
  'mcp-session-id': sessionId,
  'mcp-protocol-version': '2025-06-18',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
await fetch(`${base}/mcp`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
});

const wavResult = await jsonRequest(`${base}/mcp`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'get_tts_artifact', arguments: { job_id: jobId, filename } },
  }),
});
const wavToolResult = wavResult.data.result;
assert(wavToolResult?.structuredContent?.status === 'ready', 'WAV artifact is not ready');
assert(wavToolResult.structuredContent.mime_type === 'audio/wav', 'WAV MIME type is incorrect');
assert(
  wavToolResult.structuredContent.sha256 === createHash('sha256').update(wavBytes).digest('hex'),
  'WAV SHA-256 is incorrect',
);
const wavResource = wavToolResult.content?.find((item) => item.type === 'resource');
assert(wavResource?.resource?.blob, 'Embedded WAV blob is missing');
assert(Buffer.from(wavResource.resource.blob, 'base64').equals(wavBytes), 'Embedded WAV bytes differ');

const reportResult = await jsonRequest(`${base}/mcp`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'get_tts_artifact',
      arguments: { job_id: jobId, filename: 'tts-generation-report.json' },
    },
  }),
});
const reportResource = reportResult.data.result?.content?.find((item) => item.type === 'resource');
assert(reportResource?.resource?.text === reportText, 'Embedded report text differs');

console.log(JSON.stringify({
  status: 'passed',
  tool: 'get_tts_artifact',
  wav_bytes: wavBytes.length,
  wav_sha256: wavToolResult.structuredContent.sha256,
  json_resource: true,
}, null, 2));
