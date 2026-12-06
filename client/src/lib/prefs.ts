"use client";

// Presentation preferences kept in this browser. Not business data.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function usePreference(key: string, fallback: string) {
  const value = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key) ?? fallback,
    () => fallback,
  );
  const set = (next: string) => {
    localStorage.setItem(key, next);
    listeners.forEach((l) => l());
  };
  return [value, set] as const;
}

export type Theme = "light" | "dark" | "system";

export function useTheme() {
  const [theme, set] = usePreference("mad-theme", "light");
  return [
    theme as Theme,
    (next: Theme) => {
      set(next);
      window.dispatchEvent(new Event("mad-theme"));
    },
  ] as const;
}

export function useSidebarCollapsed() {
  const [value, set] = usePreference("mad-sidebar", "open");
  return [value === "collapsed", (collapsed: boolean) => set(collapsed ? "collapsed" : "open")] as const;
}
