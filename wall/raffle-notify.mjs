/* POST /raffle/notify — send the winner email through Resend.
 *
 * Runs only on the server (Cloudflare Worker, or the local preview server in
 * dry-run mode). The browser sends a winner reference (entryId + roundDate);
 * name and email are read here, server-side, and the email address is only
 * ever returned to an authenticated staff request, never to the public wall.
 *
 * Secrets (never in code): RAFFLE_ADMIN_TOKEN, RESEND_API_KEY,
 * SUPABASE_SERVICE_ROLE_KEY. Optional: RAFFLE_FROM.
 */
import { DEFAULT_FROM, DRAW_DATES, EVENT, COLLECT_BY, renderWinnerEmail } from "./raffle-email.mjs";

var SUPABASE_URL = "https://kqttuewfmvuuohvqbhel.supabase.co";
var RESEND_URL = "https://api.resend.com/emails";
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var MAX_BODY = 2048;

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

async function sha256(value) {
  var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return new Uint8Array(buf);
}

// Compare digests so length and content do not leak through timing.
async function tokenOk(given, expected) {
  var a = await sha256(given);
  var b = await sha256(expected);
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Staff auth shared by every /raffle/* server route. Fails closed when no token is
// configured on the server. Returns a Response to send back, or null when allowed.
export async function authorize(request, env) {
  var expected = env.RAFFLE_ADMIN_TOKEN;
  if (!expected) return json(503, { ok: false, error: "admin_token_not_configured" });
  var auth = request.headers.get("authorization") || "";
  var given = auth.indexOf("Bearer ") === 0 ? auth.slice(7).trim() : "";
  if (!given || !(await tokenOk(given, expected))) return json(401, { ok: false, error: "unauthorized" });
  return null;
}

function placeholders(from) {
  var list = [];
  if (from === DEFAULT_FROM) list.push("from-address (Sunny confirms after the Resend domain is verified)");
  list.push("collect-by date " + COLLECT_BY.en + " (Helina confirms)");
  return list;
}

export async function handleNotify(request, env, store) {
  if (request.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });

  var denied = await authorize(request, env);
  if (denied) return denied;

  var raw = await request.text();
  if (raw.length > MAX_BODY) return json(413, { ok: false, error: "body_too_large" });
  var body;
  try { body = JSON.parse(raw); } catch (err) { return json(400, { ok: false, error: "bad_json" }); }
  if (!body || typeof body !== "object") return json(400, { ok: false, error: "bad_json" });

  var entryId = String(body.entryId || "");
  var roundDate = String(body.roundDate || "");
  if (!store.allowAnyEntryId && !UUID.test(entryId)) return json(400, { ok: false, error: "bad_entry_id" });
  if (DRAW_DATES.indexOf(roundDate) < 0) return json(400, { ok: false, error: "bad_round_date" });

  var winner;
  try { winner = await store.findWinner(entryId, roundDate); } catch (err) {
    if (err && err.message === "service_key_not_configured") return json(503, { ok: false, error: "service_key_not_configured" });
    return json(502, { ok: false, error: "lookup_failed" });
  }
  // Only a confirmed winner (a raffle_winners row) can be emailed.
  if (!winner) return json(404, { ok: false, error: "winner_not_confirmed" });
  if (!winner.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(winner.email)) return json(422, { ok: false, error: "no_valid_email" });

  var from = env.RAFFLE_FROM || DEFAULT_FROM;
  var mail = renderWinnerEmail({ name: winner.name, roundDate: roundDate });
  var preview = {
    to: winner.email,
    toName: winner.name,
    from: from,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    roundDate: roundDate,
    placeholders: placeholders(from)
  };

  var wantsDry = body.dryRun === true;
  var canSend = !!env.RESEND_API_KEY && !env.LOCAL_PREVIEW;

  // Idempotent: once notified_at is set, never send again.
  if (winner.notifiedAt) {
    if (wantsDry) return json(200, Object.assign({ ok: true, status: "dry_run", reason: "requested", alreadySent: true, notifiedAt: winner.notifiedAt }, preview));
    return json(200, { ok: true, status: "already_sent", notifiedAt: winner.notifiedAt, to: winner.email, roundDate: roundDate });
  }

  if (wantsDry || !canSend) {
    var reason = wantsDry ? "requested" : (env.LOCAL_PREVIEW ? "local_preview" : "no_api_key");
    return json(200, Object.assign({ ok: true, status: "dry_run", reason: reason, alreadySent: false, notifiedAt: null }, preview));
  }

  // Claim first (only one request can flip notified_at from null), then send.
  var claimedAt = new Date().toISOString();
  var claimed;
  try { claimed = await store.claim(winner.id, claimedAt); } catch (err) { return json(502, { ok: false, error: "claim_failed" }); }
  if (!claimed) return json(200, { ok: true, status: "already_sent", notifiedAt: null, to: winner.email, roundDate: roundDate });

  var res;
  try {
    res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        "authorization": "Bearer " + env.RESEND_API_KEY,
        "content-type": "application/json",
        "idempotency-key": "raffle-winner-" + winner.id
      },
      body: JSON.stringify({ from: from, to: [winner.email], subject: mail.subject, html: mail.html, text: mail.text })
    });
  } catch (err) {
    await store.release(winner.id).catch(function () {});
    return json(502, { ok: false, error: "resend_unreachable" });
  }
  if (!res.ok) {
    await store.release(winner.id).catch(function () {});
    // Keep staff diagnostics useful without echoing recipient addresses.
    var problem = {};
    try { problem = await res.json(); } catch (err) { problem = {}; }
    var reason = typeof problem.message === "string" ? problem.message : "";
    reason = reason.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]").slice(0, 300);
    return json(502, {
      ok: false,
      error: "resend_rejected",
      resendStatus: res.status,
      resendCode: typeof problem.name === "string" ? problem.name : "",
      resendReason: reason
    });
  }
  var sent = {};
  try { sent = await res.json(); } catch (err) { sent = {}; }
  if (store.recordMessage) await store.recordMessage(winner.id, sent.id || "").catch(function () {});
  return json(200, { ok: true, status: "sent", notifiedAt: claimedAt, messageId: sent.id || null, to: winner.email, roundDate: roundDate });
}

/* Production store: Supabase REST with the service-role key (server only).
 * raffle_entries is not readable with the public anon key, so this key is the
 * only way to reach the email. */
export function createSupabaseStore(env) {
  var base = SUPABASE_URL + "/rest/v1/raffle_winners";
  function headers(extra) {
    var key = env.SUPABASE_SERVICE_ROLE_KEY;
    return Object.assign({ "apikey": key, "authorization": "Bearer " + key, "content-type": "application/json" }, extra || {});
  }
  return {
    async findWinner(entryId, roundDate) {
      if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("service_key_not_configured");
      var q = "?entry_id=eq." + entryId + "&round_date=eq." + roundDate + "&event=eq." + EVENT +
        "&select=id,name,notified_at,entry:raffle_entries(name,email)&limit=1";
      var res = await fetch(base + q, { headers: headers() });
      if (!res.ok) throw new Error("lookup " + res.status);
      var rows = await res.json();
      var row = rows && rows[0];
      if (!row) return null;
      var entry = row.entry || {};
      return { id: row.id, name: entry.name || row.name || "", email: entry.email || "", notifiedAt: row.notified_at || null };
    },
    async claim(id, at) {
      var res = await fetch(base + "?id=eq." + id + "&notified_at=is.null", {
        method: "PATCH",
        headers: headers({ "prefer": "return=representation" }),
        body: JSON.stringify({ notified_at: at })
      });
      if (!res.ok) throw new Error("claim " + res.status);
      var rows = await res.json();
      return !!(rows && rows.length);
    },
    async release(id) {
      await fetch(base + "?id=eq." + id, { method: "PATCH", headers: headers(), body: JSON.stringify({ notified_at: null }) });
    },
    async recordMessage(id, messageId) {
      await fetch(base + "?id=eq." + id, { method: "PATCH", headers: headers(), body: JSON.stringify({ notify_message_id: messageId }) });
    }
  };
}
