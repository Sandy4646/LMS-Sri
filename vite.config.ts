import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Catch common configuration mistakes before Vite can embed a server key.
// This is a packaging check only. Supabase validates user credentials.
export function checkPublicSettings(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) {
    const text = value.trim();
    if (!name.startsWith("VITE_") || !text) continue;
    if (/SERVICE_ROLE|SECRET_KEY/i.test(name) || text.startsWith("sb_secret_")) {
      throw new Error("Remove private credentials from VITE_ configuration.");
    }
    if (!/^VITE_SUPABASE_(?:ANON|PUBLISHABLE)_KEY$/.test(name) || !text.startsWith("eyJ")) continue;
    try {
      const payload = text.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
      const decode = (globalThis as unknown as { atob: (v: string) => string }).atob;
      if (JSON.parse(decode(payload)).role === "anon") continue;
    } catch { /* Only a public anon key should occupy the legacy key slot. */ }
    throw new Error("Use a public Supabase publishable key or a legacy anon key.");
  }
}

export default defineConfig(({mode}) => {
  checkPublicSettings(loadEnv(mode, ".", "VITE_"));
  return { plugins:[react()] };
});
