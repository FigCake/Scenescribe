import * as native from '../lib/native';
import type { AsrSettings } from '../lib/project';
import { formatBytes } from '../lib/format';
import { PARAKEET_LANGUAGES } from '../lib/languages';
import { alertError, ask, get, set, setStatus } from './store';
import { isCancel, newJob } from './audio';
import { runJob } from './jobs';

export const VAD_MODEL_ID = 'silero-v6.2.0';

export async function loadModels() {
  try {
    set({ models: await native.listModels() });
  } catch (e) {
    setStatus(`Couldn't read the model list: ${e instanceof Error ? e.message : String(e)}`, 'warn');
  }
}

export async function loadGpu() {
  try {
    set({ gpu: await native.gpuReport() });
  } catch {
    set({ gpu: { adapters: [], devices: [], cuda: [], note: "Couldn't read GPU information." } });
  }
  await loadCuda();
}

export async function loadCuda() {
  try {
    set({ cuda: await native.cudaStatus() });
  } catch {
    set({ cuda: null });
  }
}

export interface Accel {
  device: string;
  fallbackGpu: number | null;
  label: string;
}

function vulkanOf(gpu: native.GpuReport, name: string): number | null {
  const n = name.toLowerCase();
  const d = gpu.devices.find((x) => x.name.toLowerCase() === n) ?? gpu.devices.find((x) => !x.integrated && (x.name.toLowerCase().includes(n) || n.includes(x.name.toLowerCase())));
  return d?.index ?? null;
}

export function cudaPossible(gpu: native.GpuReport | null, cuda: native.CudaStatus | null): boolean {
  return !!gpu && !!cuda && cuda.bundled && gpu.cuda.length > 0;
}

export function resolveAccel(gpu: native.GpuReport | null, cuda: native.CudaStatus | null, setting: string): Accel {
  if (setting.startsWith('cuda:') && cudaPossible(gpu, cuda)) {
    const c = gpu!.cuda.find((x) => x.index === Number(setting.slice(5)));
    if (c) return { device: `cuda:${c.index}`, fallbackGpu: vulkanOf(gpu!, c.name), label: `${c.name} (CUDA)` };
  }
  if (setting === 'auto' && cudaPossible(gpu, cuda) && cuda!.installed) {
    const c = [...gpu!.cuda].sort((a, b) => b.vramMb - a.vramMb)[0];
    return { device: `cuda:${c.index}`, fallbackGpu: vulkanOf(gpu!, c.name), label: `${c.name} (CUDA)` };
  }
  const dev = pickDevice(gpu, setting.startsWith('cuda:') ? 'auto' : setting);
  if (dev === null) return { device: 'cpu', fallbackGpu: null, label: 'CPU' };
  return { device: `gpu:${dev}`, fallbackGpu: null, label: gpu!.devices.find((d) => d.index === dev)?.name ?? 'GPU' };
}

export async function downloadCuda(askFirst = true): Promise<boolean> {
  const st = get().cuda ?? (await native.cudaStatus());
  if (st.installed) return true;
  if (askFirst) {
    const answer = await ask({
      title: 'Download NVIDIA CUDA',
      message: `Faster transcription on NVIDIA GPUs requires NVIDIA's CUDA runtime (cudart, cuBLAS).
Downloads ${formatBytes(st.downloadSize)} from NVIDIA (about ${formatBytes(790_000_000)} installed). One-time download.
These files are covered by the NVIDIA CUDA Toolkit EULA: ${st.licenseUrl}
Without them, Vulkan GPU acceleration is used.`,
      buttons: [
        { label: 'Accept and Download', value: 'go', kind: 'primary' },
        { label: 'Not Now', value: 'cancel' },
      ],
      cancelValue: 'cancel',
    });
    if (answer !== 'go') return false;
  }
  setStatus(`Downloading CUDA from NVIDIA (${formatBytes(st.downloadSize)})…`);
  const ok = await runJob(
    { kind: 'download', label: 'CUDA Download', onCancel: 'CUDA download stopped. Run again to resume.', errorTitle: "Couldn't Download CUDA" },
    async (run) => {
      await native.cudaDownload(run.job.id);
      await loadCuda();
      setStatus('CUDA downloaded. Transcription will use the NVIDIA GPU.', 'ok');
      return true;
    },
  );
  return ok === true;
}

export async function removeCuda() {
  const st = get().cuda;
  const answer = await ask({
    title: 'Delete CUDA Files',
    message: `Delete the NVIDIA CUDA files (${formatBytes(st?.installedSize ?? 0)})? Vulkan will be used afterwards.`,
    buttons: [
      { label: 'Delete', value: 'delete', kind: 'danger' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'delete') return;
  try {
    await native.cudaRemove();
    await loadCuda();
    setStatus('CUDA files deleted.');
  } catch (e) {
    await alertError("Couldn't Delete CUDA Files", e);
  }
}

export interface Recommendation {
  modelId: string;
  reason: string;
}

export function recommendModel(gpu: native.GpuReport | null, device: string): Recommendation {
  const dev = pickDevice(gpu, device);
  if (dev === null) {
    return { modelId: 'small', reason: 'Recommended for CPU: small and fast.' };
  }
  const info = gpu!.devices.find((d) => d.index === dev)!;
  const vram = vramOf(gpu!, info.name);
  if (info.integrated) {
    return { modelId: 'large-v3-turbo-q5_0', reason: 'Recommended for integrated graphics: accurate, reduced size.' };
  }
  if (vram !== null && vram >= 5000) return { modelId: 'large-v3-turbo', reason: `Recommended for ${formatBytes(vram * 1024 * 1024)} of GPU memory: accurate and fast.` };
  if (vram !== null && vram < 3000) return { modelId: 'large-v3-turbo-q5_0', reason: 'Recommended for limited GPU memory: reduced size.' };
  return { modelId: 'large-v3-turbo', reason: 'Recommended: accurate and fast.' };
}

function vramOf(gpu: native.GpuReport, name: string): number | null {
  const a = gpu.adapters.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? gpu.adapters.find((x) => name.toLowerCase().includes(x.name.toLowerCase().slice(0, 12)));
  return a?.vramMb ?? null;
}

export function pickDevice(gpu: native.GpuReport | null, device: string): number | null {
  if (device === 'cpu' || !gpu || gpu.devices.length === 0) return null;
  if (device.startsWith('gpu:')) {
    const n = Number(device.slice(4));
    return gpu.devices.some((d) => d.index === n) ? n : null;
  }
  const discrete = gpu.devices.filter((d) => !d.integrated);
  const list = discrete.length ? discrete : gpu.devices;
  const withMem = list.map((d) => ({ d, mem: vramOf(gpu, d.name) ?? 0 })).sort((a, b) => b.mem - a.mem);
  return withMem[0]?.d.index ?? null;
}

export const PARAKEET_MODEL_ID = 'parakeet-ultra';

export function isParakeet(modelId: string | null): boolean {
  return modelId === PARAKEET_MODEL_ID;
}

export function parakeetLanguage(p: { sourceLanguage: string; detectedLanguage: string | null }): string | null {
  const lang = p.sourceLanguage !== 'auto' ? p.sourceLanguage : p.detectedLanguage;
  return lang && PARAKEET_LANGUAGES.includes(lang) ? lang : null;
}

export function effectiveModelId(asr: AsrSettings): string {
  return asr.modelId ?? recommendModel(get().gpu, asr.device).modelId;
}

export async function ensureModel(id: string): Promise<boolean> {
  const models = get().models ?? (await native.listModels());
  const m = models.find((x) => x.id === id);
  if (!m) {
    await alertError('Model Not Found', new Error(`Unknown model: ${id}`));
    return false;
  }
  if (m.downloaded) return true;
  const job = newJob('download', `Model Download (${id})`);
  set({ job });
  setStatus(`Downloading model: ${id} (${formatBytes(m.size)})`);
  try {
    await native.downloadModel(job.id, id);
    await loadModels();
    return true;
  } catch (e) {
    if (isCancel(e)) setStatus('Download stopped. Run again to resume.', 'warn');
    else await alertError("Couldn't Download Model", e);
    return false;
  } finally {
    set({ job: null });
  }
}

export async function downloadModel(id: string) {
  if (get().job) return;
  if (await ensureModel(id)) setStatus(`Model downloaded: ${id}`, 'ok');
}

export async function deleteModel(id: string) {
  const m = get().models?.find((x) => x.id === id);
  if (!m) return;
  const answer = await ask({
    title: 'Delete Model',
    message: `Delete the "${id}" model (${formatBytes(m.size)})? You'll need to download it again to use it.`,
    buttons: [
      { label: 'Delete', value: 'delete', kind: 'danger' },
      { label: 'Cancel', value: 'cancel' },
    ],
    cancelValue: 'cancel',
  });
  if (answer !== 'delete') return;
  try {
    await native.deleteModel(id);
    await loadModels();
    setStatus(`Model deleted: ${id}`);
  } catch (e) {
    await alertError("Couldn't Delete Model", e);
  }
}
