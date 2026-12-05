/* /raffle/admin/* — staff-only routes behind the same RAFFLE_ADMIN_TOKEN guard as
 * /raffle/notify. They read the real entries for a round, write the confirmed
 * winner into raffle_winners, and publish it (published_at) for the wall.
 *
 *   GET  /raffle/admin/state?round=YYYY-MM-DD   entries in that round + all winners
 *   POST /raffle/admin/confirm   { entryId, roundDate }   write the winner row
 *   POST /raffle/admin/publish   { roundDate }            set published_at
 *   POST /raffle/admin/retract   { roundDate }            delete the row (not if emailed)
 *   POST /raffle/admin/reset     local preview only
 *
 * The draw itself stays in the browser (same rules as the preview). The server only
 * checks that the picked entry really is eligible before it writes anything.
 * Emails are returned to staff only. The public wall never sees them: it reads
 * name, photo_url, round_date and published_at from raffle_winners with the anon key.
 */
import rules from "./raffle/rules.js";
import { authorize, json } from "./raffle-notify.mjs";
import { DRAW_DATES, EVENT } from "./raffle-email.mjs";

var SUPABASE_URL = "https://kqttuewfmvuuohvqbhel.supabase.co";
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var ENTRY_LIMIT = 1000;

function storeError(err) {
  var m = err && err.message;
  if (m === "service_key_not_configured") return json(503, { ok: false, error: "service_key_not_configured" });
  if (m === "db_not_ready") return json(503, { ok: false, error: "db_not_ready" });
  if (m === "conflict") return json(409, { ok: false, error: "round_has_winner" });
  return json(502, { ok: false, error: "db_error" });
}

function publicWinner(w) {
  return {
    id: w.id, entryId: w.entryId, roundDate: w.roundDate, name: w.name, email: w.email,
    photoUrl: w.photoUrl || "", publishedAt: w.publishedAt || null, notifiedAt: w.notifiedAt || null
  };
}

export async function handleAdmin(request, env, store) {
  var url = new URL(request.url);
  var route = url.pathname.replace(/^\/raffle\/admin\//, "").replace(/\/$/, "");
  var isGet = request.method === "GET";
  if (route === "state" ? !isGet : request.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });

  var denied = await authorize(request, env);
  if (denied) return denied;

  try {
    if (route === "state") return await state(url, store);
    if (route === "reset") {
      if (!store.reset) return json(404, { ok: false, error: "not_found" });
      await store.reset();
      return json(200, { ok: true });
    }
    if (route !== "confirm" && route !== "publish" && route !== "retract") return json(404, { ok: false, error: "not_found" });

    var raw = await request.text();
    if (raw.length > 2048) return json(413, { ok: false, error: "body_too_large" });
    var body;
    try { body = JSON.parse(raw); } catch (err) { return json(400, { ok: false, error: "bad_json" }); }
    if (!body || typeof body !== "object") return json(400, { ok: false, error: "bad_json" });
    var roundDate = String(body.roundDate || "");
    if (DRAW_DATES.indexOf(roundDate) < 0) return json(400, { ok: false, error: "bad_round_date" });

    if (route === "confirm") return await confirm(String(body.entryId || ""), roundDate, store);
    return await changeWinner(route, roundDate, store);
  } catch (err) {
    return storeError(err);
  }
}

async function state(url, store) {
  var round = url.searchParams.get("round") || DRAW_DATES[0];
  var win = rules.windowFor(round);
  if (!win) return json(400, { ok: false, error: "bad_round_date" });
  var entries = await store.listEntries(win);
  var winners = await store.listWinners();
  return json(200, {
    ok: true,
    sim: !!store.sim,
    round: round,
    window: { startLabel: win.startLabel, endLabel: win.endLabel },
    entries: entries,
    truncated: entries.length >= ENTRY_LIMIT,
    winners: winners.map(publicWinner)
  });
}

async function confirm(entryId, roundDate, store) {
  if (!store.allowAnyEntryId && !UUID.test(entryId)) return json(400, { ok: false, error: "bad_entry_id" });
  var winners = await store.listWinners();
  if (winners.some(function (w) { return w.roundDate === roundDate; })) return json(409, { ok: false, error: "round_has_winner" });
  var win = rules.windowFor(roundDate);
  var entries = await store.listEntries(win);
  // Re-check with the same rules the page used: one entry per email per round,
  // earlier winners excluded, photo not hidden, inside the round's window.
  var eligible = rules.eligibleEntries(entries, roundDate, winners);
  var entry = eligible.filter(function (e) { return e.id === entryId; })[0];
  if (!entry) return json(422, { ok: false, error: "not_eligible" });
  await store.insertWinner({ entryId: entry.id, roundDate: roundDate, name: entry.name, photoUrl: entry.photoUrl || "" });
  var saved = (await store.listWinners()).filter(function (w) { return w.roundDate === roundDate; })[0];
  return json(200, { ok: true, winner: publicWinner(saved) });
}

async function changeWinner(route, roundDate, store) {
  var current = (await store.listWinners()).filter(function (w) { return w.roundDate === roundDate; })[0];
  if (!current) return json(404, { ok: false, error: "winner_not_confirmed" });
  if (route === "publish") {
    if (!current.publishedAt) await store.publish(current.id, new Date().toISOString());
    var after = (await store.listWinners()).filter(function (w) { return w.roundDate === roundDate; })[0];
    return json(200, { ok: true, winner: publicWinner(after) });
  }
  // retract: take the winner back (so staff can draw again), unless the email went out.
  if (current.notifiedAt) return json(409, { ok: false, error: "already_emailed" });
  await store.retract(current.id);
  return json(200, { ok: true, retracted: roundDate });
}

/* Production store: Supabase REST with the service-role key (Worker secret only). */
export function createSupabaseAdminStore(env) {
  var rest = SUPABASE_URL + "/rest/v1/";
  function hdr(extra) {
    var key = env.SUPABASE_SERVICE_ROLE_KEY;
    return Object.assign({ apikey: key, authorization: "Bearer " + key, "content-type": "application/json" }, extra || {});
  }
  async function call(path, init) {
    if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("service_key_not_configured");
    var res = await fetch(rest + path, init);
    if (res.ok) return res;
    var code = "";
    try { code = String((await res.json()).code || ""); } catch (err) { code = ""; }
    // Missing table, column or relationship: the SQL has not been run yet.
    if (res.status === 404 || ["PGRST205", "PGRST200", "PGRST204", "42P01", "42703"].indexOf(code) >= 0) throw new Error("db_not_ready");
    if (res.status === 409 || code === "23505") throw new Error("conflict");
    throw new Error("db_error");
  }
  function winnerFrom(row) {
    var entry = row.entry || {};
    return {
      id: row.id, entryId: row.entry_id, roundDate: row.round_date, name: row.name,
      email: entry.email || "", photoUrl: row.photo_url || "",
      publishedAt: row.published_at || null, notifiedAt: row.notified_at || null
    };
  }
  return {
    async listEntries(win) {
      var q = "raffle_entries?event=eq." + EVENT + "&opted_in=eq.true" +
        "&created_at=gte." + encodeURIComponent(new Date(win.startMs).toISOString()) +
        "&created_at=lte." + encodeURIComponent(new Date(win.endMs).toISOString()) +
        "&select=id,event,name,email,social_handle,opted_in,created_at,photo:photos(photo_url,deleted)" +
        "&order=created_at.asc&limit=" + ENTRY_LIMIT;
      var rows = await (await call(q, { headers: hdr() })).json();
      return rows.map(function (r) {
        var photo = r.photo || {};
        return {
          id: r.id, event: r.event || EVENT, name: r.name || "", email: r.email || "",
          socialHandle: r.social_handle || "", photoUrl: photo.photo_url || "",
          optedIn: r.opted_in !== false, deleted: photo.deleted === true, createdAt: r.created_at
        };
      });
    },
    async listWinners() {
      var q = "raffle_winners?event=eq." + EVENT +
        "&select=id,entry_id,name,round_date,published_at,notified_at,photo_url,entry:raffle_entries(email)&order=round_date.asc";
      var rows = await (await call(q, { headers: hdr() })).json();
      return rows.map(winnerFrom);
    },
    async insertWinner(w) {
      await call("raffle_winners", {
        method: "POST",
        headers: hdr({ prefer: "return=minimal" }),
        body: JSON.stringify({ entry_id: w.entryId, event: EVENT, name: w.name, round_date: w.roundDate, photo_url: w.photoUrl || null, published_at: null })
      });
    },
    async publish(id, at) {
      await call("raffle_winners?id=eq." + encodeURIComponent(id) + "&published_at=is.null", {
        method: "PATCH", headers: hdr({ prefer: "return=minimal" }), body: JSON.stringify({ published_at: at })
      });
    },
    async retract(id) {
      await call("raffle_winners?id=eq." + encodeURIComponent(id) + "&notified_at=is.null", {
        method: "DELETE", headers: hdr({ prefer: "return=minimal" })
      });
    }
  };
}

/* Local preview store: in-memory "database" filled with the dummy entries. It
 * backs /raffle/admin/*, /raffle/notify (as the winner lookup) and the wall's
 * winners read in the local server. Nothing leaves the process. */
export function createSimStore(entries) {
  var winners = [];
  var seq = 0;
  function entryOf(id) { return (entries || []).filter(function (e) { return e.id === id; })[0]; }
  function view(w) {
    var e = entryOf(w.entryId) || {};
    return {
      id: w.id, entryId: w.entryId, roundDate: w.roundDate, name: w.name, email: e.email || "",
      photoUrl: w.photoUrl || "", publishedAt: w.publishedAt, notifiedAt: w.notifiedAt
    };
  }
  return {
    sim: true,
    allowAnyEntryId: true,
    async listEntries(win) {
      return (entries || []).filter(function (e) {
        var t = Date.parse(e.createdAt);
        return e.event === EVENT && e.optedIn !== false && t >= win.startMs && t <= win.endMs;
      }).map(function (e) { return Object.assign({}, e); });
    },
    async listWinners() { return winners.map(view); },
    async insertWinner(w) {
      if (winners.some(function (x) { return x.roundDate === w.roundDate; })) throw new Error("conflict");
      winners.push({ id: "sim-winner-" + (++seq), entryId: w.entryId, roundDate: w.roundDate, name: w.name, photoUrl: w.photoUrl || "", publishedAt: null, notifiedAt: null });
    },
    async publish(id, at) { winners.forEach(function (w) { if (w.id === id && !w.publishedAt) w.publishedAt = at; }); },
    async retract(id) { winners = winners.filter(function (w) { return w.id !== id || w.notifiedAt; }); },
    async reset() { winners = []; },
    // What the anon key would get from the public raffle_winners select.
    publicWinners() {
      return winners.filter(function (w) { return w.publishedAt; })
        .sort(function (a, b) { return a.publishedAt < b.publishedAt ? 1 : -1; })
        .map(function (w) { return { id: w.id, name: w.name, photo_url: w.photoUrl, round_date: w.roundDate, published_at: w.publishedAt }; });
    },
    // Winner lookup for POST /raffle/notify (same shape as the Supabase store).
    async findWinner(entryId, roundDate) {
      var w = winners.filter(function (x) { return x.entryId === entryId && x.roundDate === roundDate; })[0];
      if (!w) return null;
      var v = view(w);
      return { id: w.id, name: (entryOf(entryId) || {}).name || w.name, email: v.email, notifiedAt: w.notifiedAt };
    },
    async claim() { return false; },
    async release() {}
  };
}
