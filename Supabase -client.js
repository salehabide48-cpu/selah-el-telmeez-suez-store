(() => {
  const SUPABASE_URL = "https://supabase.com";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_kF_gfmZ91FsNDHUMSt4h_A_7cW5953d";

  if (!window.supabase?.createClient) {
    throw new Error(
      "مكتبة Supabase غير محمّلة. أضف سكربت supabase-js قبل supabase-client.js."
    );
  }

  window.supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
  );
})();
