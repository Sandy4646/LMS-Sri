/// <reference types="vite/client" />

// Vite exposes environment variables through import.meta.env.
// Variables prefixed with VITE_ are available to client-side code.
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
