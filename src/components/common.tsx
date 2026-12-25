import { t } from '../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';

const DOUBLE_CLICK_MS = 500;

export function Help({ title, children }: { title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const w = 280;
    const h = pop.current?.offsetHeight ?? 120;
    let left = r.left;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    setPos({ left: Math.max(8, left), top });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <span className="help">
      <button ref={btn} className={open ? 'open' : ''} onClick={() => setOpen((o) => !o)} aria-label={t('Help')} title={t('Help')}>
        ?
      </button>
      {open && (
        <div ref={pop} className="help-pop" style={pos} role="tooltip">
          {title && <b>{t(title)}</b>}
          {children}
        </div>
      )}
    </span>
  );
}

export function Dialog() {
  const dialog = useStore((s) => s.dialog);
  const primary = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const openedAt = useRef(0);

  useEffect(() => {
    if (!dialog) return;
    openedAt.current = performance.now();
    setText(dialog.input?.value ?? '');
    if (dialog.input) setTimeout(() => field.current?.focus(), 0);
    else primary.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dialog.resolve(dialog.cancelValue);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog]);

  if (!dialog) return null;
  const firstPrimary = dialog.buttons.findIndex((b) => b.kind === 'primary');
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && performance.now() - openedAt.current > DOUBLE_CLICK_MS && dialog.resolve(dialog.cancelValue)}
    >
      <div className={`modal ${dialog.detail ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={t(dialog.title)}>
        <div className="modal-title">{t(dialog.title)}</div>
        <div className="modal-body">
          <p>{dialog.message}</p>
          {dialog.detail && <pre>{dialog.detail}</pre>}
          {dialog.input && (
            <textarea
              ref={field}
              className="dialog-input"
              rows={3}
              value={text}
              placeholder={dialog.input.placeholder}
              aria-label={t(dialog.title)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  dialog.resolve('ok', text);
                }
              }}
            />
          )}
        </div>
        <div className="modal-buttons">
          {dialog.buttons.map((b, i) => (
            <button
              key={b.value}
              ref={i === (firstPrimary >= 0 ? firstPrimary : 0) ? primary : undefined}
              className={`btn ${b.kind === 'primary' ? 'primary' : b.kind === 'danger' ? 'danger' : ''}`}
              onClick={() => dialog.resolve(b.value, text)}
            >
              {t(b.label)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Splitter({
  dir,
  value,
  min,
  max,
  onChange,
  invert = false,
  onDoubleClick,
}: {
  dir: 'v' | 'h';
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  invert?: boolean;
  onDoubleClick?: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startPos = dir === 'v' ? e.clientX : e.clientY;
    const startVal = value;
    setDragging(true);
    document.body.classList.add(dir === 'v' ? 'resizing-col' : 'resizing-row');
    const move = (ev: PointerEvent) => {
      const d = (dir === 'v' ? ev.clientX : ev.clientY) - startPos;
      const next = Math.round(startVal + (invert ? -d : d));
      onChange(Math.max(min, Math.min(max, next)));
    };
    const up = () => {
      setDragging(false);
      document.body.classList.remove('resizing-col', 'resizing-row');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      className={`splitter ${dir} ${dragging ? 'dragging' : ''}`}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      role="separator"
      aria-orientation={dir === 'v' ? 'vertical' : 'horizontal'}
      title="Drag to resize · Double-click to collapse"
    />
  );
}

export function useElementSize<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, size] as const;
}
