import { useEffect, useRef, useState } from "preact/hooks";

/**
 * Loads data and, with refreshMs, reloads it in the background while the view stays open and visible.
 * Background reloads keep the current data on screen (no skeleton) and keep it if a reload fails.
 * refreshMs can change without a reload (e.g. faster after subscribing); it applies from the next reload.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], refreshMsArg?: number) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const every = useRef(refreshMsArg);
  every.current = refreshMsArg;
  useEffect(() => {
    const refreshMs = every.current;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (background: boolean) => {
      if (!background) set({ loading: true });
      fn().then(
        (data) => alive && set({ data, loading: false }),
        (e) => alive && set((s) => (background && s.data !== undefined ? s : { error: String(e?.message ?? e), loading: false })),
      ).finally(() => {
        if (alive && every.current) timer = setTimeout(tick, every.current);
      });
    };
    // Hidden tabs and closed side panels don't poll; they catch up as soon as they are visible again.
    const tick = () => (typeof document !== "undefined" && document.hidden ? (timer = setTimeout(tick, every.current)) : run(true));
    const onVisible = () => {
      if (!document.hidden && refreshMs) { clearTimeout(timer); run(true); }
    };
    run(false);
    if (refreshMs && typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      if (refreshMs && typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** Re-renders every `ms` so countdowns ("in 12m") tick on the device without any network call. */
export function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
