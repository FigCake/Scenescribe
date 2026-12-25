import workerUrl from 'jassub/dist/worker/worker.js?worker&url';
import wasmUrl from 'jassub/dist/wasm/jassub-worker.wasm?url';
import wasmWorkerUrl from 'jassub/dist/wasm/jassub-worker.js?url';
import modernWasmUrl from 'jassub/dist/wasm/jassub-worker-modern.wasm?url';
import modernWasmWorkerUrl from 'jassub/dist/wasm/jassub-worker-modern.js?url';
import fontRegular from 'pretendard/dist/web/static/woff2/Pretendard-Regular.woff2?url';
import fontBold from 'pretendard/dist/web/static/woff2/Pretendard-Bold.woff2?url';

export interface AssPreview {
  setContent(ass: string): void;
  destroy(): void;
}

export async function createAssPreview(video: HTMLVideoElement, ass: string): Promise<AssPreview | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof WebAssembly === 'undefined') return null;
  let drop = () => {};
  try {
    const { default: JASSUB } = await import('jassub');
    const abs = (u: string) => new URL(u, window.location.href).href;
    const inst = new JASSUB({
      video,
      subContent: ass,
      workerUrl: abs(workerUrl),
      wasmUrl: abs(wasmUrl),
      wasmWorkerUrl: abs(wasmWorkerUrl),
      modernWasmUrl: abs(modernWasmUrl),
      modernWasmWorkerUrl: abs(modernWasmWorkerUrl),
      fonts: [abs(fontRegular), abs(fontBold)],
      availableFonts: { pretendard: abs(fontRegular), 'pretendard bold': abs(fontBold) },
      defaultFont: 'pretendard',
      queryFonts: false,
    });
    drop = () => void Promise.resolve(inst.destroy()).catch(() => {});
    await Promise.race([inst.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
    return {
      setContent: (text: string) => {
        void inst.renderer.setTrack(text);
      },
      destroy: drop,
    };
  } catch (e) {
    console.warn('libass preview unavailable', e);
    drop();
    return null;
  }
}
