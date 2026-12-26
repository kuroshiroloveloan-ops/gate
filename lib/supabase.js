import { createClient } from "@supabase/supabase-js";

export const DEFAULT_SUPABASE_URL = "https://jjvrxpsbkhryyhsijhwk.supabase.co";
export const DEFAULT_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpqdnJ4cHNia2hyeXloc2lqaHdrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyODQ5NDAsImV4cCI6MjExMTg2MDk0MH0.9v-4f2PS7kwXlLi7UUqo6lugRTjiSNHvlTD8PD60fjY";
export const DEFAULT_PUBLIC_APP_URL = "https://gate-kappa-two.vercel.app";
export const DEFAULT_VAPID_PUBLIC_KEY =
  "BHarwyFAGr2KhKOqYQi1BCdG-Nj9aNgBIRCUBtC5pBif0ZT6kAB1QXmBp9R__fTH0VY3ECLQeqVahW9gkA12H34";

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim() || DEFAULT_SUPABASE_URL;
const supabaseAnonKey =
  (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim() || DEFAULT_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export function getSupabaseAdmin() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim() || DEFAULT_SUPABASE_URL;
  const key =
    (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      ""
    ).trim() || DEFAULT_SUPABASE_ANON_KEY;

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
