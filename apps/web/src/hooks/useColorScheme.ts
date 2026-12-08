import { useCallback, useEffect, useState } from "react";

export type ColorSchemePreference = "system" | "light" | "dark";
export type ResolvedColorScheme = "light" | "dark";

const STORAGE_KEY = "color-scheme";

function readStoredPreference(): ColorSchemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === "light" || val === "dark") return val;
  } catch {
    // Ignore storage restrictions
  }
  return "system";
}

function getSystemScheme(): ResolvedColorScheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyMetaColorScheme(preference: ColorSchemePreference) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = preference === "system" ? "light dark" : preference;
  }
}

export function useColorScheme() {
  const [preference, setPreferenceState] = useState<ColorSchemePreference>(() =>
    readStoredPreference()
  );
  const [systemScheme, setSystemScheme] = useState<ResolvedColorScheme>(() => getSystemScheme());

  const resolvedScheme: ResolvedColorScheme =
    preference === "system" ? systemScheme : preference;

  useEffect(() => {
    applyMetaColorScheme(preference);
  }, [preference]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemScheme(event.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        setPreferenceState(readStoredPreference());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setPreference = useCallback((next: ColorSchemePreference) => {
    setPreferenceState(next);
    applyMetaColorScheme(next);
    try {
      if (next === "system") {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Theme still applies even if storage is unavailable
    }
  }, []);

  // Two-state header toggle: flips opposite of rendered scheme, reverting to "system" when matching OS
  const toggleScheme = useCallback(() => {
    const target: ResolvedColorScheme = resolvedScheme === "dark" ? "light" : "dark";
    if (target === systemScheme) {
      setPreference("system");
    } else {
      setPreference(target);
    }
  }, [resolvedScheme, setPreference, systemScheme]);

  return {
    preference,
    systemScheme,
    resolvedScheme,
    setPreference,
    toggleScheme,
  };
}
