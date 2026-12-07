// Builds a publishable source-only candidate without publishing it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv.length !== 3) throw new Error('Usage: node scripts/stage-npm-candidate.mjs NEW_DIRECTORY');
const target = path.resolve(process.argv[2]);
fs.mkdirSync(target, { mode: 0o700 });
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const write = (name, value) => fs.writeFileSync(path.join(target, name), JSON.stringify(value, null, 2) + '\n');
const metadata = read('registry/server.json');
const distribution = metadata.packages[0];
const source = read('package.json');
const lock = read('package-lock.json');
const included = ['app.js', 'src', 'examples', 'bin/cube-tts-mcp.mjs', 'scripts/install-model.sh',
  'LICENSE', 'README.bg.md', 'SECURITY.md', 'THIRD-PARTY-NOTICES.md', 'DEPLOY-CPANEL.md'];
function copy(rel) {
  const from = path.join(root, rel);
  const to = path.join(target, rel);
  const stat = fs.lstatSync(from);
  if (stat.isSymbolicLink()) throw new Error('Symlink not allowed: ' + rel);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from).sort()) copy(path.join(rel, name));
  } else {
    if (!stat.isFile() || stat.size > 512000 ||
      !/\.(?:mjs|cjs|js|json|md|sh)$/.test(rel) && rel !== 'LICENSE') {
      throw new Error('Unexpected non-source entry: ' + rel);
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}
for (const file of included) copy(file);
fs.copyFileSync(path.join(root, 'registry/NPM-INSTALL.md'), path.join(target, 'README.md'));
fs.copyFileSync(path.join(root, 'registry/server.json'), path.join(target, 'server.json'));
const pkg = {
  name: distribution.identifier,
  version: distribution.version,
  mcpName: metadata.name,
  description: metadata.description,
  type: source.type,
  bin: { 'cube-tts-mcp': 'bin/cube-tts-mcp.mjs' },
  files: [...included, 'README.md', 'server.json', 'npm-shrinkwrap.json'],
  engines: { node: '>=22.0.0' },
  os: ['linux'], cpu: ['x64'],
  license: source.license,
  repository: { type: 'git', url: 'git+https://github.com/basethic/cube-tts-mcp.git' },
  homepage: metadata.websiteUrl,
  bugs: { url: metadata.repository.url + '/issues' },
  dependencies: source.dependencies,
  publishConfig: { access: 'public' }
};
lock.name = pkg.name;
lock.version = pkg.version;
Object.assign(lock.packages[''], { name: pkg.name, version: pkg.version, engines: pkg.engines, bin: pkg.bin,
  os: pkg.os, cpu: pkg.cpu });
write('package.json', pkg);
write('npm-shrinkwrap.json', lock);
fs.chmodSync(path.join(target, 'bin/cube-tts-mcp.mjs'), 0o755);
console.log('Prepared source-only candidate ' + pkg.name + '@' + pkg.version + '; no publish performed.');
