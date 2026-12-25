import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src-tauri', 'licenses');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const MAJOR = [
  {
    name: 'FFmpeg',
    what: 'Audio extraction and preview videos (separate, unmodified ffmpeg.exe)',
    license: 'LGPL-3.0-or-later (LGPL build from FFmpeg-Builds, no GPL parts). Exact version and source: FFMPEG-SOURCE.txt',
    source: 'https://ffmpeg.org/download.html , build scripts: https://github.com/FFmpeg-Builds/FFmpeg-Builds',
    files: [
      ['src-tauri/binaries/FFMPEG-LICENSE.txt', 'FFMPEG-LICENSE.txt'],
      ['third-party/GPL-3.0.txt', 'GPL-3.0.txt'],
      ['src-tauri/binaries/FFMPEG-SOURCE.txt', 'FFMPEG-SOURCE.txt'],
    ],
  },
  {
    name: 'whisper.cpp / ggml',
    what: 'Speech recognition (transcription)',
    license: 'MIT',
    source: 'https://github.com/ggml-org/whisper.cpp',
    files: [['src-tauri/engine/whisper/WHISPER-LICENSE.txt', 'WHISPER-LICENSE.txt']],
  },
  {
    name: 'sherpa-onnx',
    what: 'Voice detection, Parakeet transcription',
    license: 'Apache-2.0',
    source: 'https://github.com/k2-fsa/sherpa-onnx',
    files: [['third-party/sherpa-onnx-LICENSE.txt', 'SHERPA-ONNX-LICENSE.txt']],
  },
  {
    name: 'ONNX Runtime',
    what: 'Inference engine for sherpa-onnx',
    license: 'MIT',
    source: 'https://github.com/microsoft/onnxruntime',
    files: [['third-party/onnxruntime-LICENSE.txt', 'ONNXRUNTIME-LICENSE.txt']],
  },
  {
    name: 'JASSUB (libass WebAssembly)',
    what: 'Draws .ass subtitles in the video preview (separately loaded wasm file)',
    license: 'MIT (JASSUB), ISC (libass), plus FreeType, HarfBuzz, FriBiDi and others (including LGPL-2.1-or-later)',
    source: 'https://github.com/ThaUnknown/jassub',
    files: [['third-party/jassub-LICENSE.txt', 'JASSUB-LICENSE.txt']],
  },
  {
    name: 'Pretendard',
    what: 'Subtitle preview fonts',
    license: 'SIL Open Font License 1.1',
    source: 'https://github.com/orioncactus/pretendard',
    files: [['third-party/pretendard-LICENSE.txt', 'PRETENDARD-LICENSE.txt']],
  },
  {
    name: 'NVIDIA CUDA',
    what: 'ggml-cuda.dll is built with the CUDA Toolkit. The runtime (cudart, cuBLAS) is not bundled; it is downloaded from NVIDIA when the user agrees.',
    license: 'NVIDIA CUDA Toolkit End User License Agreement',
    source: 'https://docs.nvidia.com/cuda/eula/',
    files: [],
  },
];

const lines = [];
const push = (...l) => lines.push(...l);
push(
  `Scenescribe ${pkg.version} — Third-party notices`,
  '',
  'This program includes the open-source software below. Each is copyright its authors',
  'and used under its license. Source code is available at the addresses given.',
  '',
  '='.repeat(78),
  '1. Components',
  '='.repeat(78),
  '',
);
for (const m of MAJOR) {
  push(`■ ${m.name}`, `  Used for: ${m.what}`, `  License: ${m.license}`, `  Source: ${m.source}`);
  const copied = [];
  for (const [from, to] of m.files) {
    const p = join(root, from);
    if (existsSync(p)) {
      copyFileSync(p, join(out, to));
      copied.push(to);
    }
  }
  if (copied.length) push(`  License text: licenses/${copied.join(', licenses/')}`);
  push('');
}

const MODELS = JSON.parse(readFileSync(join(root, 'third-party', 'models.json'), 'utf8'));
push('-'.repeat(78), 'Downloadable models (not in the installer; downloaded when the user chooses)', '-'.repeat(78), '');
for (const m of MODELS) {
  push(`■ ${m.name}`, `  Used for: ${m.use}`, `  Author: ${m.author}`, `  License: ${m.license}`);
  if (m.changes) push(`  Changes: ${m.changes}`);
  push(`  Original: ${m.source}`, `  Download: ${m.download}`, '');
}

const texts = new Map();
const bodies = [];
function licenseText(dir) {
  if (!dir || !existsSync(dir)) return null;
  const names = readdirSync(dir)
    .filter((n) => /^(licen[cs]e|copying|notice)/i.test(n))
    .sort();
  if (!names.length) return null;
  return names.map((n) => readFileSync(join(dir, n), 'utf8').trim()).join('\n\n---\n\n');
}
function textRef(text) {
  if (!text) return '  (No license file; see the license name above)';
  const h = createHash('sha256').update(text.replace(/\s+/g, ' ')).digest('hex');
  if (texts.has(h)) return `  License text: same as [${texts.get(h)}] below`;
  const n = bodies.length + 1;
  texts.set(h, n);
  bodies.push({ n, text });
  return `  License text: [${n}] below`;
}

push('='.repeat(78), '2. Rust libraries', '='.repeat(78), '');
try {
  const target = process.env.SCENESCRIBE_NOTICES_TARGET || 'x86_64-pc-windows-msvc';
  const meta = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--manifest-path', join(root, 'src-tauri', 'Cargo.toml'), '--locked', '--filter-platform', target], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    }),
  );
  const ws = new Set(meta.workspace_members);
  const nodes = new Map((meta.resolve?.nodes ?? []).map((n) => [n.id, n]));
  const used = new Set();
  const stack = [...ws];
  while (stack.length) {
    const n = nodes.get(stack.pop());
    for (const d of n?.deps ?? []) {
      if (used.has(d.pkg) || !d.dep_kinds.some((k) => k.kind === null)) continue;
      used.add(d.pkg);
      stack.push(d.pkg);
    }
  }
  const crates = meta.packages.filter((p) => !ws.has(p.id) && used.has(p.id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  for (const c of crates) {
    push(`■ ${c.name} ${c.version} — ${c.license ?? c.license_file ?? 'no license stated'}`);
    if (c.repository) push(`  Source: ${c.repository}`);
    push(textRef(licenseText(dirname(c.manifest_path))), '');
  }
} catch (e) {
  push(`(Could not list the Rust libraries: ${String(e).split('\n')[0]})`, '');
}

push('='.repeat(78), '3. JavaScript libraries', '='.repeat(78), '');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const SKIP = new Set(['@types/react', 'csstype', 'rvfc-polyfill']);
for (const [key, p] of Object.entries(lock.packages).sort(([a], [b]) => a.localeCompare(b))) {
  if (!key || p.dev || p.optional) continue;
  const name = key.replace(/^.*node_modules\//, '');
  if (SKIP.has(name)) continue;
  push(`■ ${name} ${p.version} — ${p.license ?? 'no license stated'}`);
  push(textRef(licenseText(join(root, key))), '');
}

push('='.repeat(78), '4. License texts', '='.repeat(78), '');
for (const b of bodies) push(`[${b.n}]`, '', b.text, '', '-'.repeat(78), '');

writeFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), lines.join('\n'));

copyFileSync(join(root, 'LICENSE.md'), join(out, 'LICENSE.txt'));
copyFileSync(join(root, 'PRIVACY.md'), join(out, 'PRIVACY.txt'));
console.log(`Third-party notices: ${out} (${bodies.length} license texts)`);
