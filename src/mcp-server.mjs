import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { isInitializeRequest, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod/v4';

import { ArtifactError, artifactResourceUri, readJobArtifact } from './artifacts.mjs';
import { createOAuthService } from './oauth.mjs';
import ttsCore from './tts-core.cjs';

const { VOICES } = ttsCore;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JOBS_ROOT = path.resolve(process.env.CUBE_TTS_JOBS_DIR || path.join(ROOT, 'var', 'jobs'));
const STATUS_ROOT = path.join(JOBS_ROOT, '.status');
const HOST = process.env.CUBE_TTS_HOST || '127.0.0.1';
const LISTEN_TARGET = process.env.PORT || process.env.CUBE_TTS_PORT || '31415';
const TOKEN = process.env.CUBE_TTS_TOKEN || '';
const SIGNING_SECRET = process.env.CUBE_TTS_SIGNING_SECRET || '';
const OAUTH_PASSWORD = process.env.CUBE_TTS_OAUTH_PASSWORD || '';
const PUBLIC_BASE = (process.env.CUBE_TTS_PUBLIC_BASE_URL || 'http://127.0.0.1:31415').replace(/\/$/, '');
const PUBLIC_HOST = new URL(PUBLIC_BASE).hostname;
const EXTRA_ALLOWED_HOSTS = (process.env.CUBE_TTS_ALLOWED_HOSTS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const ALLOWED_HOSTS = [...new Set([HOST, PUBLIC_HOST, ...EXTRA_ALLOWED_HOSTS])];
const OAUTH_ALLOWED_REDIRECT_ORIGINS = (process.env.CUBE_TTS_OAUTH_ALLOWED_REDIRECT_ORIGINS || 'https://chatgpt.com')
  .split(',')
  .map((value) => value.trim().replace(/\/$/, ''))
  .filter(Boolean);
const MCP_RESOURCE = `${PUBLIC_BASE}/mcp`;
const DOWNLOAD_TTL_SECONDS = boundedInteger(process.env.CUBE_TTS_DOWNLOAD_TTL_SECONDS, 3600, 300, 86400);
const MCP_ARTIFACT_MAX_BYTES = boundedInteger(
  process.env.CUBE_TTS_MCP_ARTIFACT_MAX_BYTES,
  8 * 1024 * 1024,
  64 * 1024,
  16 * 1024 * 1024,
);
const RETENTION_DAYS = boundedInteger(process.env.CUBE_TTS_RETENTION_DAYS, 7, 1, 30);
const MAX_PENDING_JOBS = boundedInteger(process.env.CUBE_TTS_MAX_PENDING_JOBS, 4, 1, 20);
const MAX_RETAINED_JOBS = boundedInteger(process.env.CUBE_TTS_MAX_RETAINED_JOBS, 200, 1, 1000);
const MAX_SESSIONS = boundedInteger(process.env.CUBE_TTS_MAX_SESSIONS, 32, 1, 128);
const SESSION_IDLE_MS = boundedInteger(process.env.CUBE_TTS_SESSION_IDLE_SECONDS, 900, 60, 3600) * 1000;
const BATCH_TIMEOUT_MS = boundedInteger(process.env.CUBE_TTS_BATCH_TIMEOUT_SECONDS, 1800, 60, 7200) * 1000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const CONFIGURED_CIMD_ORIGINS = (process.env.CUBE_TTS_CIMD_ALLOWED_ORIGINS || 'https://chatgpt.com')
  .split(',')
  .map((value) => value.trim().replace(/\/$/, ''))
  .filter(Boolean);
const CIMD_ALLOWED_ORIGINS = [...new Set([
  ...CONFIGURED_CIMD_ORIGINS,
  ...(!IS_PRODUCTION ? [new URL(PUBLIC_BASE).origin] : []),
])];

// The source is public; every operator supplies their own instance and credentials.
if (TOKEN.length < 32 || SIGNING_SECRET.length < 32 || OAUTH_PASSWORD.length < 16
  || new Set([TOKEN, SIGNING_SECRET, OAUTH_PASSWORD]).size !== 3) {
  throw new Error('Set three distinct operator-generated secrets: token/signing secret >=32 characters and OAuth password >=16 characters.');
}
if (!['127.0.0.1', '::1', 'localhost'].includes(HOST)) {
  throw new Error('Use a loopback listener and your own authenticated reverse proxy; direct external bind is disabled.');
}
if (!IS_PRODUCTION && !['127.0.0.1', '[::1]', 'localhost'].includes(PUBLIC_HOST)) {
  throw new Error('A non-loopback public base requires NODE_ENV=production and HTTPS.');
}
process.umask(0o077);
if (IS_PRODUCTION && !PUBLIC_BASE.startsWith('https://')) {
  throw new Error('CUBE_TTS_PUBLIC_BASE_URL must use HTTPS in production');
}

fs.mkdirSync(STATUS_ROOT, { recursive: true, mode: 0o700 });
cleanupExpiredJobs();
recoverInterruptedJobs();

const oauthService = createOAuthService({
  root: path.resolve(process.env.CUBE_TTS_STATE_ROOT || ROOT),
  issuer: PUBLIC_BASE,
  resource: MCP_RESOURCE,
  adminToken: TOKEN,
  oauthPassword: OAUTH_PASSWORD,
  supportedScopes: ['tts.generate'],
  allowedRedirectOrigins: OAUTH_ALLOWED_REDIRECT_ORIGINS,
  cimdAllowedOrigins: CIMD_ALLOWED_ORIGINS,
  allowInsecureCimd: !IS_PRODUCTION,
});
const TOOL_SECURITY_SCHEMES = oauthService.securitySchemes;

const transports = new Map();
let initializingSessions = 0;
let pendingJobs = 0;
let generationQueue = Promise.resolve();

function pruneSessions() {
  const cutoff = Date.now() - SESSION_IDLE_MS;
  for (const [id, record] of transports) {
    if (record.lastSeen < cutoff && record.inFlight === 0) {
      transports.delete(id);
      Promise.resolve(record.transport.close()).catch(() => undefined);
    }
  }
}
setInterval(pruneSessions, Math.min(SESSION_IDLE_MS, 60000)).unref();

function identityKey(req) {
  return req.cubeAuth ? `${req.cubeAuth.kind}:${req.cubeAuth.client_id}` : null;
}

const itemSchema = z.object({
  id: z.string().max(80).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
  filename: z.string().max(100).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*\.wav$/i),
  text: z.string().min(1).max(500),
  mode: z.enum(['normal', 'isolated_word']).optional(),
  voice: z.enum(['emma', 'isabella', 'george', 'lewis']).optional(),
  speed: z.number().min(0.75).max(1.25).optional(),
  leading_padding_ms: z.number().min(0).max(1000).optional(),
  trailing_padding_ms: z.number().min(0).max(1500).optional(),
}).superRefine((item, context) => {
  if (item.mode === 'isolated_word' && !/^[A-Za-z]+(?:[-'’][A-Za-z]+)*$/.test(item.text.trim())) {
    context.addIssue({
      code: 'custom',
      path: ['text'],
      message: 'isolated_word text must contain exactly one English lexical word',
    });
  }
});

const manifestSchema = z.object({
  version: z.string().max(64).optional(),
  voice: z.enum(['emma', 'isabella', 'george', 'lewis']),
  speed: z.number().min(0.75).max(1.25).optional(),
  leading_padding_ms: z.number().min(0).max(1000).optional(),
  trailing_padding_ms: z.number().min(0).max(1500).optional(),
  target_peak_dbfs: z.number().min(-12).max(-1).optional(),
  items: z.array(itemSchema).min(1).max(100),
});

const artifactFilenameSchema = z.union([
  z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*\.wav$/i),
  z.enum(['tts-generation-report.json', 'tts-manifest.json']),
]);

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) return fallback;
  return parsed;
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, filename);
}

function readStatus(jobId) {
  const statusPath = path.join(STATUS_ROOT, `${jobId}.json`);
  if (!fs.existsSync(statusPath)) return null;
  return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
}

function writeStatus(jobId, value) {
  writeJson(path.join(STATUS_ROOT, `${jobId}.json`), value);
}

function validJobId(value) {
  return /^[A-Za-z0-9-]+$/.test(value);
}

function signaturePayload(jobId, filename, expires) {
  return `${jobId}\n${filename}\n${expires}`;
}

function signDownload(jobId, filename, expires) {
  return createHmac('sha256', SIGNING_SECRET)
    .update(signaturePayload(jobId, filename, expires))
    .digest('hex');
}

function validDownloadSignature(jobId, filename, expiresValue, signature) {
  const expires = Number(expiresValue);
  if (!Number.isInteger(expires)) return false;
  const now = Math.floor(Date.now() / 1000);
  if (expires < now || expires > now + 86400) return false;
  if (!/^[a-f0-9]{64}$/.test(String(signature || ''))) return false;
  const expected = Buffer.from(signDownload(jobId, filename, expires), 'hex');
  const received = Buffer.from(signature, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function publicUrl(jobId, filename) {
  const expires = Math.floor(Date.now() / 1000) + DOWNLOAD_TTL_SECONDS;
  const signature = signDownload(jobId, filename, expires);
  return `${PUBLIC_BASE}/jobs/${encodeURIComponent(jobId)}/${encodeURIComponent(filename)}?expires=${expires}&sig=${signature}`;
}

function cleanupExpiredJobs() {
  const cutoff = Date.now() - RETENTION_DAYS * 86400 * 1000;
  if (!fs.existsSync(JOBS_ROOT)) return;
  for (const entry of fs.readdirSync(JOBS_ROOT, { withFileTypes: true })) {
    if (entry.name === '.status') continue;
    const target = path.join(JOBS_ROOT, entry.name);
    if (!entry.isDirectory()) continue;
    const modified = fs.statSync(target).mtimeMs;
    if (modified < cutoff) fs.rmSync(target, { recursive: true, force: true });
  }
  if (!fs.existsSync(STATUS_ROOT)) return;
  for (const entry of fs.readdirSync(STATUS_ROOT, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const target = path.join(STATUS_ROOT, entry.name);
    if (fs.statSync(target).mtimeMs < cutoff) fs.rmSync(target, { force: true });
  }
}

function recoverInterruptedJobs() {
  for (const entry of fs.readdirSync(STATUS_ROOT, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.endsWith('.manifest.json')) continue;
    const jobId = entry.name.slice(0, -5);
    if (!validJobId(jobId)) continue;
    const status = readStatus(jobId);
    if (status && ['queued', 'processing'].includes(status.status)) {
      writeStatus(jobId, { ...status, status: 'failed', failed_at: new Date().toISOString(), error: 'Server restarted before completion' });
      fs.rmSync(path.join(STATUS_ROOT, `${jobId}.manifest.json`), { force: true });
    }
  }
}

function queueGeneration(jobId, manifest) {
  const outputDir = path.join(JOBS_ROOT, jobId);
  const queuedManifestPath = path.join(STATUS_ROOT, `${jobId}.manifest.json`);
  writeJson(queuedManifestPath, manifest);
  pendingJobs += 1;
  const run = async () => {
    try {
      writeStatus(jobId, {
      job_id: jobId,
      status: 'processing',
      created_at: readStatus(jobId)?.created_at,
      started_at: new Date().toISOString(),
      human_listening_required: true,
      });
      await new Promise((resolve, reject) => {
        const worker = spawn(
          process.execPath,
          [path.join(ROOT, 'src', 'batch-worker.cjs'), '--manifest', queuedManifestPath, '--output', outputDir],
          { stdio: ['ignore', 'ignore', 'pipe'], detached: true },
        );
        let stderr = '';
        worker.stderr.setEncoding('utf8');
        worker.stderr.on('data', (chunk) => {
          stderr = `${stderr}${chunk}`.slice(-16384);
        });
        const timer = setTimeout(() => {
          try { if (worker.pid) process.kill(-worker.pid, 'SIGKILL'); } catch { worker.kill('SIGKILL'); }
          reject(new Error('Batch processing deadline exceeded'));
        }, BATCH_TIMEOUT_MS);
        timer.unref();
        worker.once('error', (error) => { clearTimeout(timer); reject(error); });
        worker.once('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`Batch worker exited with code ${code}: ${stderr.trim()}`));
        });
      });
      const report = JSON.parse(fs.readFileSync(path.join(outputDir, 'tts-generation-report.json'), 'utf8'));
      writeStatus(jobId, {
        job_id: jobId,
        status: 'technical_generation_complete',
        created_at: readStatus(jobId)?.created_at,
        completed_at: new Date().toISOString(),
        human_listening_required: true,
        report_status: report.status,
      });
    } catch (error) {
      console.error(`TTS job ${jobId} failed`, error);
      writeStatus(jobId, {
        job_id: jobId,
        status: 'failed',
        created_at: readStatus(jobId)?.created_at,
        failed_at: new Date().toISOString(),
        human_listening_required: true,
        error: 'Generation failed; consult the local operator logs.',
      });
    } finally {
      pendingJobs = Math.max(0, pendingJobs - 1);
      if (fs.existsSync(queuedManifestPath)) fs.rmSync(queuedManifestPath, { force: true });
    }
  };
  generationQueue = generationQueue.then(run, run);
  generationQueue.catch(() => undefined);
}

function completedJobResult(jobId, status) {
  const reportPath = path.join(JOBS_ROOT, jobId, 'tts-generation-report.json');
  if (!fs.existsSync(reportPath)) return { ...status, status: 'failed', error: 'Generation report is missing' };
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  return {
    ...status,
    files: report.items.map((item) => ({
      filename: item.filename,
      url: publicUrl(jobId, item.filename),
      resource_uri: artifactResourceUri(jobId, item.filename),
      sha256: item.sha256,
      duration_seconds: item.duration_seconds,
    })),
    report_url: publicUrl(jobId, 'tts-generation-report.json'),
    manifest_url: publicUrl(jobId, 'tts-manifest.json'),
    report_resource_uri: artifactResourceUri(jobId, 'tts-generation-report.json'),
    manifest_resource_uri: artifactResourceUri(jobId, 'tts-manifest.json'),
  };
}

function createServer() {
  const server = new McpServer(
    { name: 'cube-local-tts', version: '0.5.8' },
    {
      maxToolInputElements: 1500,
      instructions:
        'Generate British English WAV only from an approved manifest. Use mode isolated_word for one English lexical word so the server synthesizes a punctuated direct word and removes detached leading and trailing model artifacts. Call generate_tts_batch, poll get_tts_job until complete, then call get_tts_artifact once for every WAV and required JSON file. Verify each SHA-256 before H5P insertion. For isolated_word only, the server transparently falls back from Isabella to Lewis for the validated lexical exceptions they and its; the QA report records requested_voice, actual_voice and fallback_reason. Human listening QA remains mandatory.',
    },
  );

  server.registerTool(
    'list_tts_voices',
    {
      title: 'List Cube TTS voices',
      description: 'List the locally available British English voices before creating a TTS manifest.',
      inputSchema: {},
      outputSchema: {
        voices: z.array(z.object({ id: z.string(), label: z.string(), locale: z.string(), gender: z.string() })),
      },
      securitySchemes: TOOL_SECURITY_SCHEMES,
      _meta: { securitySchemes: TOOL_SECURITY_SCHEMES },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const voices = Object.entries(VOICES).map(([id, voice]) => ({
        id,
        label: voice.label,
        locale: voice.locale,
        gender: voice.gender,
      }));
      return {
        structuredContent: { voices },
        content: [{ type: 'text', text: `Available voices: ${voices.map((voice) => voice.id).join(', ')}.` }],
      };
    },
  );

  server.registerTool(
    'generate_tts_batch',
    {
      title: 'Queue Cube TTS batch',
      description:
        'Queue versioned 24 kHz mono PCM16 British English WAV generation from an approved local lesson manifest. Set item mode to isolated_word for server-side direct-word edge cleanup; normal remains the default. For the validated isolated-word exceptions they and its, requested Isabella is transparently synthesized with Lewis and reported as a voice fallback. Poll get_tts_job with the returned job_id.',
      inputSchema: { manifest: manifestSchema },
      outputSchema: {
        job_id: z.string(),
        status: z.string(),
        human_listening_required: z.boolean(),
      },
      securitySchemes: TOOL_SECURITY_SCHEMES,
      _meta: { securitySchemes: TOOL_SECURITY_SCHEMES },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ manifest }) => {
      cleanupExpiredJobs();
      try { ttsCore.validateManifest(manifest); } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      const retained = fs.readdirSync(STATUS_ROOT).filter((name) => name.endsWith('.json') && !name.endsWith('.manifest.json')).length;
      if (pendingJobs >= MAX_PENDING_JOBS || retained >= MAX_RETAINED_JOBS) {
        return { isError: true, content: [{ type: 'text', text: 'Instance job capacity reached; retry after jobs complete or the operator clears expired artifacts.' }] };
      }
      const jobId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
      const status = {
        job_id: jobId,
        status: 'queued',
        created_at: new Date().toISOString(),
        human_listening_required: true,
      };
      writeStatus(jobId, status);
      queueGeneration(jobId, manifest);
      return {
        structuredContent: {
          job_id: jobId,
          status: status.status,
          human_listening_required: true,
        },
        content: [{ type: 'text', text: `TTS job ${jobId} is queued. Poll get_tts_job until it completes.` }],
      };
    },
  );

  server.registerTool(
    'get_tts_job',
    {
      title: 'Get Cube TTS job',
      description: 'Check a queued TTS job and return artifact names, SHA-256 values, MCP resource URIs and signed compatibility links when generation completes. Use get_tts_artifact to retrieve bytes for automated H5P assembly.',
      inputSchema: { job_id: z.string().max(128).regex(/^[A-Za-z0-9-]+$/) },
      outputSchema: {
        job_id: z.string(),
        status: z.string(),
        human_listening_required: z.boolean(),
        files: z.array(z.object({
          filename: z.string(),
          url: z.string(),
          resource_uri: z.string(),
          sha256: z.string(),
          duration_seconds: z.number(),
        })).optional(),
        report_url: z.string().optional(),
        manifest_url: z.string().optional(),
        report_resource_uri: z.string().optional(),
        manifest_resource_uri: z.string().optional(),
        error: z.string().optional(),
      },
      securitySchemes: TOOL_SECURITY_SCHEMES,
      _meta: { securitySchemes: TOOL_SECURITY_SCHEMES },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ job_id: jobId }) => {
      const status = readStatus(jobId);
      if (!status) {
        return {
          structuredContent: { job_id: jobId, status: 'not_found', human_listening_required: true, error: 'Job not found' },
          content: [{ type: 'text', text: `TTS job ${jobId} was not found.` }],
        };
      }
      const result = status.status === 'technical_generation_complete' ? completedJobResult(jobId, status) : status;
      const content = [{
        type: 'text',
        text: result.files
          ? `TTS job ${jobId}: ${result.status}. Retrieve every required file with get_tts_artifact before H5P assembly.`
          : `TTS job ${jobId}: ${result.status}.`,
      }];
      if (result.files) {
        content.push(...result.files.map((file) => ({
          type: 'resource_link',
          uri: file.url,
          name: file.filename,
          mimeType: 'audio/wav',
          description: 'Locally generated lesson audio; human listening QA is required.',
        })));
        content.push({
          type: 'resource_link',
          uri: result.report_url,
          name: 'tts-generation-report.json',
          mimeType: 'application/json',
        });
      }
      return { structuredContent: result, content };
    },
  );

  server.registerTool(
    'get_tts_artifact',
    {
      title: 'Retrieve Cube TTS artifact bytes',
      description:
        'Retrieve one completed WAV, TTS manifest or QA report as an embedded MCP resource. Use this instead of downloading the signed HTTPS URL when assembling an H5P package.',
      inputSchema: {
        job_id: z.string().max(128).regex(/^[A-Za-z0-9-]+$/),
        filename: artifactFilenameSchema,
      },
      outputSchema: {
        job_id: z.string(),
        filename: z.string(),
        status: z.string(),
        mime_type: z.string().optional(),
        size_bytes: z.number().int().nonnegative().optional(),
        sha256: z.string().optional(),
        resource_uri: z.string().optional(),
        transport_encoding: z.string().optional(),
        error: z.string().optional(),
      },
      securitySchemes: TOOL_SECURITY_SCHEMES,
      _meta: { securitySchemes: TOOL_SECURITY_SCHEMES },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ job_id: jobId, filename }) => {
      const status = readStatus(jobId);
      if (!status) {
        const result = { job_id: jobId, filename, status: 'not_found', error: 'Job not found' };
        return {
          structuredContent: result,
          content: [{ type: 'text', text: `TTS job ${jobId} was not found.` }],
          isError: true,
        };
      }
      if (status.status !== 'technical_generation_complete') {
        const result = {
          job_id: jobId,
          filename,
          status: 'not_ready',
          error: `Job status is ${status.status}`,
        };
        return {
          structuredContent: result,
          content: [{ type: 'text', text: `TTS job ${jobId} is not ready: ${status.status}.` }],
          isError: true,
        };
      }

      try {
        const artifact = readJobArtifact(JOBS_ROOT, jobId, filename, MCP_ARTIFACT_MAX_BYTES);
        const result = {
          job_id: jobId,
          filename,
          status: 'ready',
          mime_type: artifact.mimeType,
          size_bytes: artifact.sizeBytes,
          sha256: artifact.sha256,
          resource_uri: artifact.resourceUri,
          transport_encoding: artifact.mimeType === 'application/json' ? 'utf-8' : 'base64',
        };
        const embeddedResource = artifact.mimeType === 'application/json'
          ? {
              type: 'resource',
              resource: {
                uri: artifact.resourceUri,
                mimeType: artifact.mimeType,
                text: artifact.bytes.toString('utf8'),
              },
            }
          : {
              type: 'resource',
              resource: {
                uri: artifact.resourceUri,
                mimeType: artifact.mimeType,
                blob: artifact.bytes.toString('base64'),
              },
            };
        return {
          structuredContent: result,
          content: [
            {
              type: 'text',
              text: `Retrieved ${filename} (${artifact.sizeBytes} bytes, SHA-256 ${artifact.sha256}) inside MCP.`,
            },
            embeddedResource,
          ],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Artifact retrieval failed';
        const code = error instanceof ArtifactError ? error.code : 'internal_error';
        const result = { job_id: jobId, filename, status: code, error: message };
        return {
          structuredContent: result,
          content: [{ type: 'text', text: `Could not retrieve ${filename}: ${message}.` }],
          isError: true,
        };
      }
    },
  );
  // MCP SDK 1.30.0 preserves securitySchemes only in _meta when it serializes
  // tools/list. Current OpenAI clients require the canonical top-level field as
  // well. Mirror it into both locations while keeping the SDK's normal handler.
  const originalToolsListHandler = server.server._requestHandlers.get('tools/list');
  if (!originalToolsListHandler) throw new Error('MCP tools/list handler is not initialized');
  server.server.removeRequestHandler('tools/list');
  server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
    const result = await originalToolsListHandler(request, extra);
    return {
      ...result,
      tools: result.tools.map((tool) => ({
        ...tool,
        securitySchemes: TOOL_SECURITY_SCHEMES,
        _meta: {
          ...(tool._meta || {}),
          securitySchemes: TOOL_SECURITY_SCHEMES,
        },
      })),
    };
  });
  return server;
}

// Keep the private listen address separate from the public reverse-proxy hostname.
// Passenger binds the app locally, while requests arrive with Host: tts.example.com.
const app = createMcpExpressApp({ host: HOST, allowedHosts: ALLOWED_HOSTS, maxRequestBodySize: 128 * 1024 });
oauthService.installRoutes(app);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'cube-local-tts', version: '0.5.8', authentication: 'oauth2-cimd-pkce-dcr-confidential-compat' });
});

app.get('/jobs/:jobId/:filename', (req, res) => {
  const { jobId, filename } = req.params;
  if (!validJobId(jobId)) return res.status(400).send('Invalid job ID');
  if (!artifactFilenameSchema.safeParse(filename).success) return res.status(400).send('Invalid filename');
  if (!validDownloadSignature(jobId, filename, req.query.expires, req.query.sig)) {
    return res.status(401).send('Invalid or expired download link');
  }
  const status = readStatus(jobId);
  if (!status || status.status !== 'technical_generation_complete') return res.status(404).send('Not found');
  try {
    const artifact = readJobArtifact(JOBS_ROOT, jobId, filename, MCP_ARTIFACT_MAX_BYTES);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.type(artifact.mimeType).send(artifact.bytes);
  } catch { return res.status(404).send('Not found'); }
});

// ChatGPT must inspect the MCP tool metadata before it can start OAuth. The
// middleware permits only discovery methods without a token; tools/call stays
// protected and returns both HTTP and MCP OAuth challenges.
app.use('/mcp', oauthService.authenticateMcpRequest);

app.post('/mcp', async (req, res) => {
  let record;
  let reserved = false;
  try {
    pruneSessions();
    const sessionId = req.headers['mcp-session-id'];
    const identity = identityKey(req);
    if (sessionId) record = transports.get(sessionId);
    if (!record && !sessionId && isInitializeRequest(req.body)) {
      if (transports.size + initializingSessions >= MAX_SESSIONS) {
        return res.status(429).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Instance session capacity reached' }, id: req.body?.id ?? null });
      }
      initializingSessions += 1;
      reserved = true;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: true,
        maxRequestBodySize: 128 * 1024,
        onsessioninitialized: (id) => transports.set(id, record),
      });
      record = { transport, owner: identity, lastSeen: Date.now(), inFlight: 0 };
      transport.onclose = () => {
        if (transport.sessionId) transports.delete(transport.sessionId);
      };
      const server = createServer();
      await server.connect(transport);
    } else if (!record) {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: invalid or missing MCP session' },
        id: null,
      });
    }
    // Discovery sessions can be claimed by the first authenticated client.
    // Once claimed, they cannot be reused under a different client identity.
    if (record.owner && record.owner !== identity) {
      return res.status(403).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session belongs to another authenticated client' }, id: req.body?.id ?? null });
    }
    if (identity) record.owner = identity;
    record.lastSeen = Date.now();
    record.inFlight += 1;
    try {
      await record.transport.handleRequest(req, res, req.body);
    } finally {
      record.inFlight -= 1;
      record.lastSeen = Date.now();
    }
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  } finally {
    if (reserved) initializingSessions -= 1;
  }
});

app.get('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').send('Method Not Allowed'));

function start() {
  const numericPort = /^\d+$/.test(String(LISTEN_TARGET)) ? Number(LISTEN_TARGET) : null;
  if (numericPort !== null) {
    if (numericPort < 1 || numericPort > 65535) throw new Error('PORT must be 1-65535');
    return app.listen(numericPort, HOST, () => {
      console.log(`Cube Local TTS MCP listening on ${HOST}:${numericPort}`);
    });
  }
  return app.listen(LISTEN_TARGET, () => {
    console.log('Cube Local TTS MCP listening on the Passenger-provided socket');
  });
}

export { app, start };
