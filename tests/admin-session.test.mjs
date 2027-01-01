import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const admin = read("../admin.js");
const authFunction = read("../supabase/functions/admin-device-auth/index.ts");
const migration = read("../supabase/migrations/20270101020000_admin_mfa_session_manual_lock.sql");
const totiChat = read("../supabase/functions/toti-chat/index.ts");
const totiVoice = read("../supabase/functions/toti-voice/index.ts");

test("admin UI has no client-side MFA expiry timer", () => {
  assert.doesNotMatch(admin, /adminMfaExpiryTimer|ADMIN_MFA_SESSION_TTL_MS|expiresAt/);
});

test("admin UI offers immediate lock and explicit logout", () => {
  assert.match(admin, /id="storeAdminLock"/);
  assert.match(admin, /endAdminSession\("local"/);
  assert.match(admin, /endAdminSession\("global"/);
  assert.match(admin, /webAuthnRequest\("logout"\)/);
});

test("page reload restores only a session with a server-verified MFA grant", () => {
  assert.match(admin, /auth\.getUser\(\)/);
  assert.match(admin, /rpc\("has_store_admin_mfa"\)/);
  assert.match(admin, /if \(mfaVerified !== true\)/);
  assert.match(admin, /await openAdminAfterAuthentication\(\)/);
  assert.doesNotMatch(admin, /Always require the PIN at the start of a new page load/);
  assert.doesNotMatch(admin, /if \(session\) \{\s*const \{ error: signOutError \} = await storeSupabase\.auth\.signOut\(\)/);
});

test("returning to the foreground revalidates MFA instead of forcing logout", () => {
  assert.match(admin, /revalidateAdminSessionAfterReturn/);
  assert.match(admin, /document.addEventListener\("visibilitychange"/);
  assert.match(admin, /event.persisted\) void revalidateAdminSessionAfterReturn/);
});

test("server creates an MFA grant without an application expiry", () => {
  assert.match(authFunction, /expires_at:\s*null/);
  assert.doesNotMatch(authFunction, /ADMIN_MFA_SESSION_TTL_MS/);
});

test("database function keeps admin and session binding and permits only null or future expiry", () => {
  assert.match(migration, /public\.is_store_admin\(\)/);
  assert.match(migration, /s\.session_id = \(auth\.jwt\(\) ->> 'session_id'\)::uuid/);
  assert.match(migration, /s\.expires_at is null or s\.expires_at > now\(\)/);
  assert.match(migration, /revoke all on function public\.has_store_admin_mfa\(\) from public, anon/);
  assert.match(migration, /grant execute on function public\.has_store_admin_mfa\(\) to authenticated/);
});

test("Toti chat and voice continue requiring MFA", () => {
  assert.match(totiChat, /client\.rpc\("has_store_admin_mfa"\)/);
  assert.match(totiVoice, /client\.rpc\("has_store_admin_mfa"\)/);
});
