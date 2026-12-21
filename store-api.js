import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const SUPABASE_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_kF_gfmZ91FsNDHUMSt4h_A_7cW5953d";

export const storeSupabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
