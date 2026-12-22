// ---------------------------------------------------------------------------
// Storage layer: a tiny key-value API backed by Supabase (one `kv` table).
// This is the ONLY file that talks to the backend — the game code above it
// uses the same sGet/sSet/sList API it used inside Claude artifacts, plus
// realtime subscriptions so updates arrive instantly instead of by polling.
// ---------------------------------------------------------------------------

import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Surface a loud, clear error during development if env vars are missing
  console.error(
    "Missing Supabase configuration. Copy .env.example to .env and fill in " +
    "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see README step 2)."
  );
}

export const supabase = createClient(url || "http://localhost", anonKey || "missing");

// ---- connection health -----------------------------------------------------
// Every read and write reports in here, so the screen can show when it is
// struggling, and anything waiting to retry wakes as soon as the network is back.
const net = { fails: 0, unsaved: 0, listeners: new Set(), sleepers: new Set() };
let netState = { down: false, unsaved: false };

function publish() {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const next = { down: offline || net.fails >= 2 || net.unsaved > 0, unsaved: net.unsaved > 0 };
  if (next.down === netState.down && next.unsaved === netState.unsaved) return;
  netState = next;
  net.listeners.forEach((f) => f(next));
}
function report(ok) { net.fails = ok ? 0 : net.fails + 1; publish(); }
const wakeAll = () => { net.sleepers.forEach((f) => f()); };
/** Wait a while, or less if the network comes back first. */
export function pause(ms) {
  return new Promise((res) => {
    const done = () => { clearTimeout(t); net.sleepers.delete(done); res(); };
    const t = setTimeout(done, ms);
    net.sleepers.add(done);
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { publish(); wakeAll(); });
  window.addEventListener("offline", publish);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") wakeAll(); });
}
export const netStatus = () => netState;
/** Follow the connection: calls back with { down, unsaved }. Returns unsubscribe fn. */
export function onNet(f) { net.listeners.add(f); return () => net.listeners.delete(f); }

/** Run one request, giving up after 8 seconds instead of hanging. */
async function request(build) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const { data, error } = await build().abortSignal(ctrl.signal);
    if (error) throw error;
    report(true);
    return { ok: true, data };
  } catch (e) {
    console.warn("Connection problem:", (e && e.message) || e);
    report(false);
    return { ok: false, data: null };
  } finally {
    clearTimeout(t);
  }
}

// ---- writes ----------------------------------------------------------------
// One queue per key. A failed save is tried again until it lands; if a newer
// value arrives meanwhile it replaces the old one, so saves never go backwards.
const queues = new Map();

/** Write a JSON value to a key (upsert). Resolves once it is really saved. */
export function sSet(key, val) {
  return new Promise((res) => {
    let q = queues.get(key);
    if (!q) { q = { val: null, dirty: false, waiters: [], running: false, failed: false }; queues.set(key, q); }
    q.val = val; q.dirty = true; q.waiters.push(res);
    if (!q.running) drain(key, q);
  });
}
async function drain(key, q) {
  q.running = true;
  let wait = 600;
  while (q.dirty) {
    const val = q.val, waiting = q.waiters;
    q.dirty = false; q.waiters = [];
    const { ok } = await request(() => supabase.from("kv").upsert({ key, value: val, updated_at: new Date().toISOString() }));
    if (ok) {
      if (q.failed) { q.failed = false; net.unsaved -= 1; publish(); }
      waiting.forEach((r) => r(true));
      wait = 600;
    } else {
      if (!q.failed) { q.failed = true; net.unsaved += 1; publish(); }
      q.dirty = true; q.waiters = [...waiting, ...q.waiters];
      await pause(wait);
      wait = Math.min(wait * 1.7, 5000);
    }
  }
  q.running = false;
}

// ---- reads -----------------------------------------------------------------
/** Read a JSON value. { ok, value }: ok is false if the network failed, which is
 *  not the same as the value being missing (ok true, value null). */
export async function sRead(key) {
  const { ok, data } = await request(() => supabase.from("kv").select("value").eq("key", key).maybeSingle());
  return { ok, value: data ? data.value : null };
}

/** Read a JSON value, retrying until the network answers. */
export async function sGet(key) {
  for (let wait = 600; ; wait = Math.min(wait * 1.7, 5000)) {
    const r = await sRead(key);
    if (r.ok) return r.value;
    await pause(wait);
  }
}

/** Load all players in a room, sorted by join time; null if the network failed. */
export async function loadRoster(code) {
  const { ok, data } = await request(() => supabase.from("kv").select("key, value").like("key", `hr:${code}:p:%`));
  if (!ok) return null;
  return (data || [])
    .map((r) => ({ id: r.key.split(":").pop(), ...r.value }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

// ---- reactions: sent device to device, never stored ------------------------
/** Join a room's reaction channel. Returns { send, close }. */
export function openReactions(code, onReaction) {
  const ch = supabase
    .channel(`rx-${code}`, { config: { broadcast: { self: false } } })
    .on("broadcast", { event: "r" }, (m) => onReaction(m.payload || {}))
    .subscribe();
  return {
    send: (payload) => { try { Promise.resolve(ch.send({ type: "broadcast", event: "r", payload })).catch(() => {}); } catch { /* only a reaction */ } },
    close: () => supabase.removeChannel(ch),
  };
}

/**
 * Subscribe to realtime changes on a single key.
 * onChange receives the new value (or null on delete). Returns unsubscribe fn.
 */
export function subscribeKey(key, onChange) {
  const ch = supabase
    .channel(`kv-${key}-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "kv", filter: `key=eq.${key}` },
      (payload) => onChange(payload.new ? payload.new.value : null)
    )
    .subscribe();
  return () => supabase.removeChannel(ch);
}

/**
 * Subscribe to realtime changes on any key with a given prefix
 * (used for the player roster). onChange fires with no arguments —
 * callers re-fetch the roster. Returns unsubscribe fn.
 */
export function subscribePrefix(prefix, onChange) {
  const ch = supabase
    .channel(`kvp-${prefix}-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "kv" },
      (payload) => {
        const k = payload.new?.key || payload.old?.key;
        if (k && k.startsWith(prefix)) onChange();
      }
    )
    .subscribe();
  return () => supabase.removeChannel(ch);
}
