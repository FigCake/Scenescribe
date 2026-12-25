import * as native from '../lib/native';
import { get, set } from './store';

export const WAVE_PER_SEC = 50;

let loading: string | null = null;

export async function loadWave() {
  const path = get().project.audioResult?.wavPath ?? null;
  if (!path) {
    if (get().wave) set({ wave: null });
    return;
  }
  if (get().wave?.path === path || loading === path) return;
  if (get().wave) set({ wave: null });
  loading = path;
  try {
    const peaks = await native.waveform(path, WAVE_PER_SEC);
    if (get().project.audioResult?.wavPath === path) set({ wave: { path, perSec: WAVE_PER_SEC, peaks: Uint8Array.from(peaks) } });
  } catch {
  } finally {
    loading = null;
  }
}
