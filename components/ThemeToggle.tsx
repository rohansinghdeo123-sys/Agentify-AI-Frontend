"use client";

import { useEffect, useSyncExternalStore } from "react";
import styles from "./theme-toggle.module.css";

type ThemeMode = "dark" | "light";
const THEME_CHANGE_EVENT = "agentify-theme-change";

function getStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  return localStorage.getItem("agentify-theme") === "dark" ? "dark" : "light";
}

function applyTheme(theme: ThemeMode) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("agentify-theme", theme);
}

function subscribeToTheme(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(THEME_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onStoreChange);
  };
}

export default function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const theme = useSyncExternalStore(subscribeToTheme, getStoredTheme, () => "light");
  const nextTheme = theme === "dark" ? "light" : "dark";

  useEffect(() => {
    // Reconcile after a mount/recovery and changes from another tab. Read the
    // live store so the initial server snapshot cannot overwrite a saved theme.
    document.documentElement.setAttribute("data-theme", getStoredTheme());
  }, [theme]);

  const toggleTheme = () => {
    applyTheme(nextTheme);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      data-theme-toggle
      aria-label="Dark theme"
      aria-pressed={theme === "dark"}
      title={`Switch to ${nextTheme} theme`}
      className={compact ? `${styles.button} ${styles.compact}` : styles.button}
    >
      <span className={styles.caption} aria-hidden="true">
        <span className={styles.dayLabel}>Day mode</span>
        <span className={styles.nightLabel}>Night mode</span>
      </span>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.nightSky} />
        <span className={styles.shootingStar} />
        <span className={styles.sun} />
        <span className={styles.moon} />
        <span className={styles.clouds} />
        <span className={styles.thumb} data-theme-thumb />
      </span>
    </button>
  );
}
