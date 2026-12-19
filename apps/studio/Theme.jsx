import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { Moon, Sun } from "lucide-react";
import { t } from "./common";

const Theme = createContext(null);
const preference = window.matchMedia("(prefers-color-scheme: dark)");
function readMode() {
  const value = localStorage.theme;
  return value === "dark" || value === "light" ? value : "system";
}
export function ThemeProvider({ children }) {
  const [mode, setMode] = useState(readMode);
  const [system, setSystem] = useState(preference.matches);
  const dark = mode === "system" ? system : mode === "dark";
  useLayoutEffect(() => {
    const update = (e) => setSystem(e.matches);
    const sync = (e) => {
      if (!e.key || e.key === "theme") setMode(readMode());
    };
    preference.addEventListener("change", update);
    window.addEventListener("storage", sync);
    return () => {
      preference.removeEventListener("change", update);
      window.removeEventListener("storage", sync);
    };
  }, []);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  function choose(value) {
    localStorage.theme = value;
    setMode(value);
  }
  return (
    <Theme.Provider value={{ mode, dark, choose }}>{children}</Theme.Provider>
  );
}
export const useTheme = () => useContext(Theme);
export function ThemeButton() {
  const { dark, choose } = useTheme();
  const label = dark
    ? t("Gunakan tema terang", "Use light theme")
    : t("Gunakan tema gelap", "Use dark theme");
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={label}
      title={label}
      onClick={() => choose(dark ? "light" : "dark")}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
}
export function ThemeSelect() {
  const { mode, choose } = useTheme();
  return (
    <select
      aria-label={t("Tema", "Theme")}
      value={mode}
      onChange={(e) => choose(e.target.value)}
    >
      <option value="system">{t("Ikuti sistem", "System")}</option>
      <option value="light">{t("Terang", "Light")}</option>
      <option value="dark">{t("Gelap", "Dark")}</option>
    </select>
  );
}
