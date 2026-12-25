import * as native from '../lib/native';
import { buildExport, encodeForFile, kindInfo, suggestName, type ExportKind, type ExportOptions } from '../lib/exportSubs';
import { baseName, extName, mediaTitle } from '../lib/paths';
import { alertError, get, set, setStatus, updateSettings } from './store';
import { uiLocale } from '../lib/format';

export function openExport(kind?: ExportKind) {
  set({ modal: 'export', ...(kind ? { exportKind: kind } : {}) });
}

export function setExportOptions(patch: Partial<ExportOptions>) {
  updateSettings((s) => ({ ...s, exportOptions: { ...s.exportOptions, ...patch } }));
}

export function folderOf(path: string): string {
  const parts = path.split(/([\\/])/);
  let end = parts.length - 1;
  while (end > 0 && parts[end] === '') end -= 2;
  return parts.slice(0, Math.max(0, end)).join('');
}

export function suggestedPath(kind: ExportKind): string {
  const { project: p, path } = get();
  const base = p.media.path ? mediaTitle(p.media.path, p.media.kind) : path ? baseName(path) : 'subtitles';
  const dir = p.media.path ? folderOf(p.media.path) : path ? folderOf(path) : '';
  const src = p.sourceLanguage !== 'auto' ? p.sourceLanguage : p.detectedLanguage;
  return dir + suggestName(base, kind, p.targetLanguage, src);
}

export async function saveExport(kind: ExportKind): Promise<boolean> {
  const p = get().project;
  const o = get().settings.exportOptions;
  const info = kindInfo(kind);
  const r = buildExport(p, kind, o);
  if (r.lines === 0) {
    setStatus('Nothing to export.', 'warn');
    return false;
  }
  const target = await native.pickSavePath(`Save ${info.label}`, suggestedPath(kind), [{ name: info.ext === 'ass' ? 'ASS Subtitles' : info.ext === 'vtt' ? 'WebVTT Subtitles' : 'SRT Subtitles', extensions: [info.ext] }]);
  if (!target) return false;
  const file = extName(target).toLowerCase() === info.ext ? target : `${target}.${info.ext}`;
  try {
    await native.writeTextFile(file, encodeForFile(r.text, o));
  } catch (e) {
    await alertError("Couldn't Save Subtitles", e);
    return false;
  }
  set({ exportedRevision: get().revision });
  const extra = [r.filled ? `${r.filled} untranslated filled with source` : null, r.skipped ? `${r.skipped} untranslated skipped` : null].filter(Boolean).join(', ');
  setStatus(`Saved ${r.lines.toLocaleString(uiLocale())} lines as ${info.label}${extra ? ` (${extra})` : ''}: ${file}`, 'ok');
  return true;
}
