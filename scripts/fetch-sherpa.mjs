import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

export const SHERPA_VERSION = '2.0.1';

const WHEELS = {
  win32: [
    {
      url: 'https://files.pythonhosted.org/packages/68/ea/8f02cc34c19d956697dda2f2c470c14cd6b7af77f3ae855c514a86039b68/sherpa_onnx_core-2.0.1-py3-none-win_amd64.whl',
      sha256: '08890e9ea23ed2f59f81d5840c63b6b5cc8674d0f6e48d9069126a848aa0e022',
      files: ['sherpa_onnx/lib/sherpa-onnx-c-api.dll', 'sherpa_onnx/lib/onnxruntime.dll'],
    },
    {
      url: 'https://files.pythonhosted.org/packages/b0/3a/9f82ebb08a1836c88b47747b0c19098e9fa04cb7837e1b960e0e5d184aa6/sherpa_onnx_bin-2.0.1-py3-none-win_amd64.whl',
      sha256: '92a89fe4ab616a1bfc57f0c21aae898fafb13b2a44d84cc552da6e2740660f5b',
      files: ['sherpa_onnx_bin-2.0.1.data/data/Scripts/sherpa-onnx-offline.exe'],
    },
  ],
  linux: [
    {
      url: 'https://files.pythonhosted.org/packages/9a/4e/d946cc081864c8c242e787a73dd2ea61f861445f3d4207787d873e4dc65d/sherpa_onnx_core-2.0.1-py3-none-manylinux2014_x86_64.whl',
      sha256: 'f4ee0ab91c4ae596e0e49d7de32522a946295e038a652f1c1884d89014ee4ec2',
      files: ['sherpa_onnx/lib/libsherpa-onnx-c-api.so', 'sherpa_onnx/lib/libonnxruntime.so'],
    },
    {
      url: 'https://files.pythonhosted.org/packages/8c/c1/1135ef20d5243192b86c5b2abb1a6c45705280e5f41124a10f0eaa812657/sherpa_onnx_bin-2.0.1-py3-none-manylinux2014_x86_64.whl',
      sha256: 'af4d40a346415fbc4519af662350914662b435e8231072dcaac4697f79ecbaa2',
      files: ['sherpa_onnx_bin-2.0.1.data/data/bin/sherpa-onnx-offline'],
    },
  ],
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');
const outDir = join(root, 'src-tauri', 'engine', 'sherpa');
const stamp = join(outDir, 'BUILD.txt');
const wheels = WHEELS[process.platform];
if (!wheels || process.arch !== 'x64') {
  console.log(`sherpa-onnx: skipped, ${process.platform}-${process.arch} is not supported yet`);
  process.exit(0);
}
const flavor = `${SHERPA_VERSION} ${process.platform} core+offline`;
if (!force && existsSync(stamp) && readFileSync(stamp, 'utf8').startsWith(flavor)) {
  console.log(`sherpa-onnx ready: ${flavor}`);
  process.exit(0);
}

function unzipEntries(buf, wanted) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip directory is damaged.');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted.includes(name)) continue;
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw) : null;
    if (!data) throw new Error(`Unsupported compression method (${method}): ${name}`);
    if (data.length !== size) throw new Error(`Size mismatch: ${name}`);
    out.set(name, data);
  }
  for (const w of wanted) if (!out.has(w)) throw new Error(`${w} not found in the wheel.`);
  return out;
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const sums = [];
for (const wheel of wheels) {
  const res = await fetch(wheel.url);
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${wheel.url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const actual = createHash('sha256').update(buf).digest('hex');
  if (actual !== wheel.sha256) throw new Error(`SHA-256 mismatch: ${actual} != ${wheel.sha256}`);
  sums.push(`sha256 ${actual}\n${wheel.url}`);
  for (const [name, data] of unzipEntries(buf, wheel.files)) {
    const dest = join(outDir, name.split('/').pop());
    writeFileSync(dest, data);
    if (process.platform !== 'win32') chmodSync(dest, 0o755);
  }
}
copyFileSync(join(root, 'third-party', 'sherpa-onnx-LICENSE.txt'), join(outDir, 'SHERPA-ONNX-LICENSE.txt'));
copyFileSync(join(root, 'third-party', 'onnxruntime-LICENSE.txt'), join(outDir, 'ONNXRUNTIME-LICENSE.txt'));
writeFileSync(stamp, `${flavor}\n${sums.join('\n')}\n`);
console.log(`sherpa-onnx ready (${flavor}) → ${outDir}`);
