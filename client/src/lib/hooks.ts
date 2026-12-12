"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./api";

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

/** Loads data and refetches after any change. `key` identifies what `load` depends on. */
export function useQuery<T>(key: string, load: () => Promise<T>) {
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  const [state, setState] = useState<{ key?: string; data?: T; error?: string }>({});

  const refetch = useCallback(() => {
    loader.current().then(
      (data) => setState({ key, data }),
      (e) => setState({ key, error: message(e) }),
    );
  }, [key]);

  useEffect(() => {
    refetch();
    return api.subscribe(refetch);
  }, [refetch]);

  const current = state.key === key ? state : {};
  return { data: current.data, error: current.error, loading: state.key !== key, refetch };
}

/** Runs a user action with pending and error feedback. Ignores repeat clicks while pending. */
export function useAction() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  return { run, pending, error };
}

/** Form state that survives navigation and reloads within the tab. Never use for passwords. */
export function useDraft<T extends object>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      return { ...initial, ...JSON.parse(sessionStorage.getItem(key) ?? "{}") };
    } catch {
      return initial;
    }
  });
  const set = (patch: Partial<T>) =>
    setValue((v) => {
      const next = { ...v, ...patch };
      sessionStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  const clear = () => sessionStorage.removeItem(key);
  return [value, set, clear] as const;
}

/** Warns before closing or reloading the tab while `dirty`. */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

const noop = () => () => {};
/** False during server rendering and hydration, true afterwards. */
export const useIsClient = () => useSyncExternalStore(noop, () => true, () => false);


/** The value, once it has stopped changing for `ms`. Shared by every search box. */
export function useDebounced<T>(value: T, ms = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
