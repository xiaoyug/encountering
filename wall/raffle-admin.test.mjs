import test from "node:test";
import assert from "node:assert/strict";
import { handleAdmin, createSimStore, createSupabaseAdminStore } from "./raffle-admin.mjs";

var TOKEN = "admin-test-token";
var ENV = { RAFFLE_ADMIN_TOKEN: TOKEN };

function entry(id, name, email, createdAt, over) {
  return Object.assign({ id: id, event: "mushenzhen-2026", name: name, email: email, socialHandle: "", photoUrl: "assets/demo/" + id + ".jpg", optedIn: true, deleted: false, createdAt: createdAt }, over || {});
}
function entries() {
  return [
    entry("e1", "Maya Chen", "maya@example.com", "2026-12-01T10:00:00+08:00"),
    entry("e2", "Maya Again", "MAYA@example.com", "2026-12-02T10:00:00+08:00"),
    entry("e3", "Jordan Lee", "jordan@example.com", "2026-12-03T10:00:00+08:00"),
    entry("e4", "Hidden", "hidden@example.com", "2026-12-03T11:00:00+08:00", { deleted: true }),
    entry("e5", "Round Two", "two@example.com", "2026-12-12T10:00:00+08:00"),
    entry("e6", "Maya Later", "maya@example.com", "2026-12-13T10:00:00+08:00"),
    entry("e7", "Other Event", "other@example.com", "2026-12-03T12:00:00+08:00", { event: "other" })
  ];
}
function call(store, method, path, body, token, env) {
  var headers = {};
  if (token !== null) headers.authorization = "Bearer " + (token === undefined ? TOKEN : token);
  return handleAdmin(new Request("https://example.test" + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) }), env || ENV, store);
}

test("admin routes use the same guard: no token configured is 503, wrong token 401", async function () {
  var store = createSimStore(entries());
  assert.equal((await call(store, "GET", "/raffle/admin/state?round=2026-12-11", undefined, TOKEN, {})).status, 503);
  assert.equal((await call(store, "GET", "/raffle/admin/state?round=2026-12-11", undefined, "nope")).status, 401);
  assert.equal((await call(store, "GET", "/raffle/admin/state?round=2026-12-11", undefined, null)).status, 401);
  assert.equal((await call(store, "POST", "/raffle/admin/confirm", { entryId: "e1", roundDate: "2026-12-11" }, "nope")).status, 401);
  assert.equal((await call(store, "GET", "/raffle/admin/confirm")).status, 405);
  assert.equal((await call(store, "POST", "/raffle/admin/nothing", {})).status, 404);
});

test("state: entries of the round window plus all winners, for staff only", async function () {
  var store = createSimStore(entries());
  var data = await (await call(store, "GET", "/raffle/admin/state?round=2026-12-11")).json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.entries.map(function (e) { return e.id; }).sort(), ["e1", "e2", "e3", "e4"]);
  assert.equal(data.entries[0].email.length > 0, true);
  assert.deepEqual(data.winners, []);
  assert.equal((await call(store, "GET", "/raffle/admin/state?round=2026-12-12")).status, 400);
});

test("confirm writes the winner, publish sets published_at, one winner per round", async function () {
  var store = createSimStore(entries());
  var res = await call(store, "POST", "/raffle/admin/confirm", { entryId: "e1", roundDate: "2026-12-11" });
  var data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.winner.entryId, "e1");
  assert.equal(data.winner.publishedAt, null);
  assert.equal(data.winner.photoUrl, "assets/demo/e1.jpg");
  // Not on the public wall until published.
  assert.deepEqual(store.publicWinners(), []);
  var pub = await (await call(store, "POST", "/raffle/admin/publish", { roundDate: "2026-12-11" })).json();
  assert.equal(typeof pub.winner.publishedAt, "string");
  var wall = store.publicWinners();
  assert.equal(wall.length, 1);
  // The public read has name, photo, round, time. No email, no entry id.
  assert.deepEqual(Object.keys(wall[0]).sort(), ["id", "name", "photo_url", "published_at", "round_date"]);
  assert.equal(JSON.stringify(wall).indexOf("@"), -1);
  // Publishing again is harmless; a second winner for the same round is refused.
  assert.equal((await call(store, "POST", "/raffle/admin/publish", { roundDate: "2026-12-11" })).status, 200);
  assert.equal((await call(store, "POST", "/raffle/admin/confirm", { entryId: "e3", roundDate: "2026-12-11" })).status, 409);
});

test("confirm re-checks the rules on the server", async function () {
  var store = createSimStore(entries());
  var post = function (id, round) { return call(store, "POST", "/raffle/admin/confirm", { entryId: id, roundDate: round }); };
  assert.equal((await post("e4", "2026-12-11")).status, 422);   // hidden photo
  assert.equal((await post("e7", "2026-12-11")).status, 422);   // other event
  assert.equal((await post("e5", "2026-12-11")).status, 422);   // outside the round window
  assert.equal((await post("e2", "2026-12-11")).status, 422);   // same email as e1: only the earliest entry counts
  assert.equal((await post("nope", "2026-12-11")).status, 422);
  assert.equal((await post("e1", "2026-12-12")).status, 400);   // not a draw date
  // Previous winners are excluded from later rounds, even unpublished ones.
  assert.equal((await post("e1", "2026-12-11")).status, 200);
  assert.equal((await post("e6", "2026-12-15")).status, 422);   // maya@example.com already won round one
  assert.equal((await post("e5", "2026-12-15")).status, 200);   // a different person in round two's window (12 Dec) is fine
});

test("retract removes a winner, but not one that was already emailed", async function () {
  var store = createSimStore(entries());
  await call(store, "POST", "/raffle/admin/confirm", { entryId: "e1", roundDate: "2026-12-11" });
  await call(store, "POST", "/raffle/admin/publish", { roundDate: "2026-12-11" });
  var gone = await call(store, "POST", "/raffle/admin/retract", { roundDate: "2026-12-11" });
  assert.equal(gone.status, 200);
  assert.deepEqual(store.publicWinners(), []);
  assert.equal((await call(store, "POST", "/raffle/admin/retract", { roundDate: "2026-12-11" })).status, 404);
  // Draw again after the retract works.
  assert.equal((await call(store, "POST", "/raffle/admin/confirm", { entryId: "e3", roundDate: "2026-12-11" })).status, 200);
  // Mark as emailed through the sim store internals: retract must refuse.
  var winners = await store.listWinners();
  var fake = Object.assign({}, store, { listWinners: async function () { return winners.map(function (w) { return Object.assign({}, w, { notifiedAt: "2026-12-11T10:00:00Z" }); }); } });
  assert.equal((await call(fake, "POST", "/raffle/admin/retract", { roundDate: "2026-12-11" })).status, 409);
});

test("reset exists only on the local preview store", async function () {
  var sim = createSimStore(entries());
  await call(sim, "POST", "/raffle/admin/confirm", { entryId: "e1", roundDate: "2026-12-11" });
  assert.equal((await call(sim, "POST", "/raffle/admin/reset", {})).status, 200);
  assert.equal((await sim.listWinners()).length, 0);
  var prod = createSupabaseAdminStore({ SUPABASE_SERVICE_ROLE_KEY: "x" });
  assert.equal((await call(prod, "POST", "/raffle/admin/reset", {})).status, 404);
});

test("production store: tables not set up gives db_not_ready, missing service key gives 503", async function () {
  var saved = globalThis.fetch;
  try {
    var noKey = createSupabaseAdminStore({ RAFFLE_ADMIN_TOKEN: TOKEN });
    var res = await call(noKey, "GET", "/raffle/admin/state?round=2026-12-11");
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "service_key_not_configured");

    globalThis.fetch = async function () { return new Response(JSON.stringify({ code: "PGRST205", message: "Could not find the table" }), { status: 404 }); };
    var store = createSupabaseAdminStore({ RAFFLE_ADMIN_TOKEN: TOKEN, SUPABASE_SERVICE_ROLE_KEY: "svc" });
    var notReady = await call(store, "GET", "/raffle/admin/state?round=2026-12-11", undefined, TOKEN, { RAFFLE_ADMIN_TOKEN: TOKEN });
    assert.equal(notReady.status, 503);
    assert.equal((await notReady.json()).error, "db_not_ready");
  } finally {
    globalThis.fetch = saved;
  }
});

test("production store: queries stay on the server with the service key, and map rows", async function () {
  var saved = globalThis.fetch;
  var seen = [];
  try {
    globalThis.fetch = async function (url, init) {
      seen.push({ url: String(url), init: init });
      if (String(url).indexOf("raffle_entries") >= 0) {
        return new Response(JSON.stringify([{ id: "11111111-1111-4111-8111-111111111111", event: "mushenzhen-2026", name: "Maya", email: "maya@example.com", social_handle: "@m", opted_in: true, created_at: "2026-12-02T02:00:00+00:00", photo: { photo_url: "https://cdn.example/p.jpg", deleted: false } }]), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    };
    var store = createSupabaseAdminStore({ RAFFLE_ADMIN_TOKEN: TOKEN, SUPABASE_SERVICE_ROLE_KEY: "svc_key" });
    var data = await (await call(store, "GET", "/raffle/admin/state?round=2026-12-11", undefined, TOKEN, { RAFFLE_ADMIN_TOKEN: TOKEN })).json();
    assert.equal(data.entries[0].photoUrl, "https://cdn.example/p.jpg");
    assert.equal(data.entries[0].socialHandle, "@m");
    assert.equal(data.sim, false);
    assert.equal(seen.length, 2);
    seen.forEach(function (s) {
      assert.match(s.url, /^https:\/\/kqttuewfmvuuohvqbhel\.supabase\.co\/rest\/v1\//);
      assert.equal(s.init.headers.authorization, "Bearer svc_key");
    });
    assert.match(seen[0].url, /event=eq\.mushenzhen-2026/);
    assert.match(seen[0].url, /opted_in=eq\.true/);
  } finally {
    globalThis.fetch = saved;
  }
});
