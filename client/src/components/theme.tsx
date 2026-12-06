"use client";

import { useTheme, type Theme } from "@/lib/prefs";

// Runs while the HTML is parsed, so the saved theme is applied before the first paint.
const script = `(function(){var q=matchMedia("(prefers-color-scheme: dark)");function a(){var t;try{t=localStorage.getItem("mad-theme")}catch(e){}document.documentElement.dataset.theme=t==="dark"||(t==="system"&&q.matches)?"dark":"light"}a();q.addEventListener("change",a);addEventListener("mad-theme",a);addEventListener("storage",a)})()`;

/** Pattern from the Next.js "preventing flash before hydration" guide. */
export function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  return (
    <fieldset>
      <legend className="sr-only">Theme</legend>
      <div className="inline-flex flex-wrap gap-1 rounded-xl border border-line bg-surface-2 p-1">
        {(["light", "dark", "system"] as Theme[]).map((value) => (
          <label key={value}
            className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-sm font-medium capitalize text-ink-2 has-checked:bg-surface has-checked:text-ink has-checked:ring-1 has-checked:ring-line-strong has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="radio" name="theme" className="sr-only" checked={theme === value} onChange={() => setTheme(value)} />
            {value}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
