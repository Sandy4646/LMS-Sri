import { createClient } from "@supabase/supabase-js";

// Vite exposes only variables prefixed with VITE_ to browser code.
// Supabase accepts either the legacy anon key or the newer publishable key.
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

export const isSupabaseConfigured = Boolean(
  url &&
  key &&
  /^https:\/\/[A-Za-z0-9-]+\.supabase\.co\/?$/.test(url) &&
  !url.includes("YOUR_PROJECT") &&
  !key.includes("YOUR_")
);

export const supabase = isSupabaseConfigured
  ? createClient(url!, key!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;
