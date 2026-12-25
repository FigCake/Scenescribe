import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WHISPER_VERSION = 'v1.9.5';
export const CUDA_BUILD_REV = 'cu12.8-r1';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');
const isWin = process.platform === 'win32';
const wantVulkan = !process.argv.includes('--no-vulkan') && (isWin || !!process.env.VULKAN_SDK);
const outDir = join(root, 'src-tauri', 'engine', 'whisper');
const stamp = join(outDir, 'BUILD.txt');
const flavor = `${WHISPER_VERSION} ${process.platform} ${wantVulkan ? 'vulkan' : 'cpu'}`;

const cudaDir = join(root, 'src-tauri', 'engine', 'cuda');

mkdirSync(cudaDir, { recursive: true });
if (!readdirSync(cudaDir).length) {
  writeFileSync(join(cudaDir, 'NOTE.txt'), 'This build has no CUDA backend. (node scripts/build-whisper.mjs --cuda)\n');
}
if (process.argv.includes('--cuda')) {
  await buildCuda();
  process.exit(0);
}

if (!force && existsSync(stamp) && readFileSync(stamp, 'utf8').startsWith(flavor)) {
  console.log(`whisper.cpp ready: ${flavor}`);
  process.exit(0);
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

const cache = join(root, '.cache');
const src = join(cache, `whisper.cpp-${WHISPER_VERSION}`);
mkdirSync(cache, { recursive: true });
if (!existsSync(join(src, 'CMakeLists.txt'))) {
  rmSync(src, { recursive: true, force: true });
  run('git', ['clone', '--depth', '1', '--branch', WHISPER_VERSION, 'https://github.com/ggml-org/whisper.cpp', src]);
}

const build = join(src, `build-${wantVulkan ? 'vulkan' : 'cpu'}`);
const cfg = [
  '-S', src,
  '-B', build,
  '-DCMAKE_BUILD_TYPE=Release',
  '-DBUILD_SHARED_LIBS=ON',
  '-DWHISPER_BUILD_TESTS=OFF',
  '-DWHISPER_BUILD_EXAMPLES=ON',
  '-DWHISPER_SDL2=OFF',
  '-DWHISPER_CURL=OFF',
  '-DGGML_NATIVE=OFF',
  '-DGGML_BACKEND_DL=ON',
  '-DGGML_CPU_ALL_VARIANTS=ON',
  `-DGGML_VULKAN=${wantVulkan ? 'ON' : 'OFF'}`,
];
if (!isWin) cfg.push('-DCMAKE_BUILD_RPATH=$ORIGIN', '-DCMAKE_INSTALL_RPATH=$ORIGIN');
run('cmake', cfg);
run('cmake', ['--build', build, '--config', 'Release', '-j', '4', '--target', 'whisper-cli', 'whisper-vad-speech-segments']);

const binDirs = [join(build, 'bin', 'Release'), join(build, 'bin')].filter(existsSync);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const keep = (name) =>
  /^(whisper-cli|whisper-vad-speech-segments)(\.exe)?$/.test(name) || /\.(dll)$/i.test(name) || /\.so(\.\d+)*$/.test(name);
let copied = 0;
for (const dir of binDirs) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && keep(e.name) && !existsSync(join(outDir, e.name))) {
      copyFileSync(join(dir, e.name), join(outDir, e.name));
      copied++;
    }
  }
}
if (!isWin) {
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(so|dylib)(\.\d+)*$/.test(e.name) && !existsSync(join(outDir, e.name))) {
        copyFileSync(p, join(outDir, e.name));
        copied++;
      }
    }
  };
  walk(build);
}
copyFileSync(join(src, 'LICENSE'), join(outDir, 'WHISPER-LICENSE.txt'));
writeFileSync(stamp, `${flavor}\n`);
console.log(`whisper.cpp built (${flavor}): ${copied} files → ${outDir}`);

function msvcEnv() {
  const vswhere = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
  const vcvars = join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  const out = execFileSync('cmd.exe', ['/d', '/s', '/c', `"call "${vcvars}" >nul && set"`], { encoding: 'utf8', windowsVerbatimArguments: true });
  const env = {};
  for (const line of out.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
  }
  return env;
}

async function buildCuda() {
  const stampCuda = join(cudaDir, 'BUILD.txt');
  const flavorCuda = `${WHISPER_VERSION} ${process.platform} ${CUDA_BUILD_REV}`;
  if (!force && existsSync(stampCuda) && readFileSync(stampCuda, 'utf8').startsWith(flavorCuda)) {
    console.log(`CUDA backend ready: ${flavorCuda}`);
    return;
  }
  const cache = join(root, '.cache');
  const src = join(cache, `whisper.cpp-${WHISPER_VERSION}`);
  mkdirSync(cache, { recursive: true });
  if (!existsSync(join(src, 'CMakeLists.txt'))) {
    rmSync(src, { recursive: true, force: true });
    execFileSync('git', ['clone', '--depth', '1', '--branch', WHISPER_VERSION, 'https://github.com/ggml-org/whisper.cpp', src], { stdio: 'inherit' });
  }
  const env = isWin ? { ...process.env, ...msvcEnv() } : process.env;
  const cudaHome = process.env.CUDA_PATH || process.env.CUDA_HOME;
  const nvcc = cudaHome ? join(cudaHome, 'bin', isWin ? 'nvcc.exe' : 'nvcc') : 'nvcc';
  const build = join(src, 'build-cuda');
  const cfg = [
    '-S', src, '-B', build, '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=ON',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_EXAMPLES=OFF',
    '-DWHISPER_SDL2=OFF',
    '-DWHISPER_CURL=OFF',
    '-DGGML_NATIVE=OFF',
    '-DGGML_BACKEND_DL=ON',
    '-DGGML_VULKAN=OFF',
    '-DGGML_CUDA=ON',
    `-DCMAKE_CUDA_COMPILER=${nvcc.replaceAll('\\', '/')}`,
    '-DCMAKE_CUDA_FLAGS=-allow-unsupported-compiler',
  ];
  if (!isWin) cfg.push('-DCMAKE_BUILD_RPATH=$ORIGIN');
  execFileSync('cmake', cfg, { stdio: 'inherit', env });
  execFileSync('cmake', ['--build', build, '--config', 'Release', '-j', '4', '--target', 'ggml-cuda'], { stdio: 'inherit', env });
  const name = isWin ? 'ggml-cuda.dll' : 'libggml-cuda.so';
  const find = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        const r = find(p);
        if (r) return r;
      } else if (e.name === name) return p;
    }
    return null;
  };
  const dll = find(build);
  if (!dll) throw new Error(`${name} not found.`);
  rmSync(cudaDir, { recursive: true, force: true });
  mkdirSync(cudaDir, { recursive: true });
  copyFileSync(dll, join(cudaDir, name));
  copyFileSync(join(src, 'LICENSE'), join(cudaDir, 'WHISPER-LICENSE.txt'));
  writeFileSync(stampCuda, `${flavorCuda}\n`);
  console.log(`CUDA backend built (${flavorCuda}) → ${cudaDir}`);
}
