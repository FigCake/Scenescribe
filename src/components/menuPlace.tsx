import { useLayoutEffect, useRef, type ReactNode } from 'react';

const M = 4;

export function placeInView(el: HTMLElement, p: { x: number; y: number; flipX: number; flipY?: number }) {
  el.style.maxHeight = `${window.innerHeight - 2 * M}px`;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = p.x + w > window.innerWidth - M ? p.flipX - w : p.x;
  const top = p.y + h > window.innerHeight - M ? (p.flipY !== undefined ? p.flipY - h : window.innerHeight - M - h) : p.y;
  el.style.left = `${Math.max(M, Math.min(left, window.innerWidth - M - w))}px`;
  el.style.top = `${Math.max(M, Math.min(top, window.innerHeight - M - h))}px`;
}

export function SubMenuPanel({ className, children, ...rest }: { className: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const r = parent.getBoundingClientRect();
    placeInView(el, { x: r.right, y: r.top - M, flipX: r.left });
  });
  return (
    <div ref={ref} className={className} {...rest}>
      {children}
    </div>
  );
}
