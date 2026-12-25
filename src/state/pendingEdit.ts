let pending: (() => void) | null = null;

export function holdPending(commit: () => void): () => void {
  pending = commit;
  return () => {
    if (pending === commit) pending = null;
  };
}

export function commitPending() {
  pending?.();
}
