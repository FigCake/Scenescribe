import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = 'autobuild-2026-12-23-12-40';
const VERSION = 'n8.1.4-43-gfc652537fd';
const RELEASE = `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/${TAG}`;
const MIRROR_TAG = `ffmpeg-lgpl-${VERSION}`;
const MIRROR = `https://github.com/FigCake/scenescribe/releases/download/${MIRROR_TAG}`;
const ASSETS = {
  windows: { name: `ffmpeg-${VERSION}-win64-lgpl-8.1.zip`, sha256: '9669430b586a37f44e5f112645f287a01ce668e64b8c20daeb0b64fcbcad1bcb', exe: 'ffmpeg.exe' },
  linux: { name: `ffmpeg-${VERSION}-linux64-lgpl-8.1.tar.xz`, sha256: '580b2472c3c801ab25b01c70b2c4b393c461cdb766278d0412eed926cf3ee8b3', exe: 'ffmpeg' },
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');

const host = /host: (\S+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1];
if (!host) throw new Error('Could not get the target platform from rustc.');
const isWin = host.includes('windows');
const asset = host.startsWith('x86_64-') ? (isWin ? ASSETS.windows : host.includes('linux') ? ASSETS.linux : null) : null;
const outDir = join(root, 'src-tauri', 'binaries');
const out = join(outDir, `ffmpeg-${host}${isWin ? '.exe' : ''}`);
const sourceFile = join(outDir, 'FFMPEG-SOURCE.txt');
mkdirSync(outDir, { recursive: true });

const have = existsSync(sourceFile) ? readFileSync(sourceFile, 'utf8').split('\n')[0] : '';
if (existsSync(out) && !force && (!asset || have === asset.name)) {
  console.log(`ffmpeg ready: ${out}`);
  process.exit(0);
}

async function download(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fromMirror(name) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) return await download(`${MIRROR}/${name}`).catch(() => null);
  const api = { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  try {
    const rel = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${MIRROR_TAG}`, { headers: { ...api, Accept: 'application/vnd.github+json' } });
    if (!rel.ok) throw new Error(`Release ${MIRROR_TAG} not found (${rel.status})`);
    const a = (await rel.json()).assets?.find((x) => x.name === name);
    if (!a) throw new Error(`${name} not found in release ${MIRROR_TAG}`);
    const hop = await fetch(a.url, { headers: { ...api, Accept: 'application/octet-stream' }, redirect: 'manual' });
    if (hop.status >= 300 && hop.status < 400 && hop.headers.get('location')) return await download(hop.headers.get('location'));
    if (!hop.ok) throw new Error(`Download failed ${hop.status}`);
    return Buffer.from(await hop.arrayBuffer());
  } catch (e) {
    console.warn(`Mirror download failed, trying the public copy: ${e.message}`);
    return await download(`${MIRROR}/${name}`).catch(() => null);
  }
}

function findFile(dir, name) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const r = findFile(p, name);
      if (r) return r;
    } else if (e.name.toLowerCase() === name) return p;
  }
  return null;
}

if (asset) {
  console.log(`Downloading ${asset.name}`);
  const archive = (await fromMirror(asset.name)) ?? (await download(`${RELEASE}/${asset.name}`));
  const actual = createHash('sha256').update(archive).digest('hex');
  if (actual !== asset.sha256) throw new Error(`SHA-256 mismatch: ${actual} != ${asset.sha256}`);
  const tmp = mkdtempSync(join(tmpdir(), 'scenescribe-ffmpeg-'));
  const archivePath = join(tmp, asset.name);
  writeFileSync(archivePath, archive);
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archivePath, '-C', tmp]);
  const exe = findFile(tmp, asset.exe);
  if (!exe) throw new Error(`${asset.exe} not found in the archive.`);
  copyFileSync(exe, out);
  if (!isWin) chmodSync(out, 0o755);
  const license = findFile(tmp, 'license.txt');
  if (!license) throw new Error('LICENSE.txt not found in the archive.');
  copyFileSync(license, join(outDir, 'FFMPEG-LICENSE.txt'));
  const commit = /-g([0-9a-f]+)$/.exec(VERSION)?.[1];
  writeFileSync(
    sourceFile,
    [
      asset.name,
      `sha256 ${actual}`,
      `Binary: ${RELEASE}/${asset.name}`,
      `FFmpeg source: https://git.ffmpeg.org/ffmpeg.git (release/8.1, commit ${commit}) · https://github.com/FFmpeg/FFmpeg/tree/${commit}`,
      `Build scripts and bundled library versions: https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/${TAG} (scripts.d)`,
      `Copies of the binary, FFmpeg source and build scripts: https://github.com/FigCake/scenescribe/releases/tag/${MIRROR_TAG}`,
      '',
    ].join('\n'),
  );
  rmSync(tmp, { recursive: true, force: true });
} else {
  const src =
    process.env.SCENESCRIBE_FFMPEG ||
    execFileSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' }).split('\n')[0].trim();
  if (!src || !existsSync(src)) throw new Error('ffmpeg not found. Install ffmpeg or set SCENESCRIBE_FFMPEG to its path.');
  copyFileSync(src, out);
  chmodSync(out, 0o755);
}

const info = execFileSync(out, ['-hide_banner', '-version'], { encoding: 'utf8' });
if (asset && /--enable-(gpl|nonfree)\b/.test(info)) throw new Error(`Not an LGPL build: ${out}`);
console.log(`ffmpeg ready: ${out} (${(statSync(out).size / 1e6).toFixed(1)} MB)\n  ${info.split('\n')[0]}`);

