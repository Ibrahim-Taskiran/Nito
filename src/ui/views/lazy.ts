// Heavy screens load on first use, so the app shell starts with a small bundle.
// After start-up, idle time fetches them anyway, so opening one later does not wait.
const loaders = {
  reader: () => import("./ReaderView.svelte"),
  split: () => import("./SplitView.svelte"),
  study: () => import("./StudyView.svelte"),
  plan: () => import("./PlanView.svelte"),
  notes: () => import("./NotesView.svelte"),
  ai: () => import("./AiView.svelte"),
  search: () => import("./SearchView.svelte"),
};
export type LazyView = keyof typeof loaders;

const cache = new Map<LazyView, ReturnType<(typeof loaders)[LazyView]>>();

export function view<K extends LazyView>(name: K): ReturnType<(typeof loaders)[K]> {
  let p = cache.get(name);
  if (!p) {
    p = loaders[name]();
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p as ReturnType<(typeof loaders)[K]>;
}

/** Fetch every screen in idle time, the reader first. */
export function prefetchViews(): void {
  const idle = (globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f) => setTimeout(f, 300));
  const names = Object.keys(loaders) as LazyView[];
  const next = () => {
    const name = names.shift();
    if (!name) return;
    void view(name).finally(() => idle(next));
  };
  idle(next);
}
