import test from "node:test";
import assert from "node:assert/strict";
import { handleNotify } from "./raffle-notify.mjs";
import { handleAdmin, createSimStore } from "./raffle-admin.mjs";
import { renderWinnerEmail, roundLabels, DEFAULT_FROM } from "./raffle-email.mjs";

var ID = "11111111-1111-4111-8111-111111111111";
var TOKEN = "test-staff-token";

function fakeStore(over) {
  var state = { notifiedAt: null, claims: 0, releases: 0, messages: [] };
  var store = {
    state: state,
    findWinner: async function () { return Object.assign({ id: "w1", name: "Maya Chen", email: "maya@example.com", notifiedAt: state.notifiedAt }, over || {}); },
    claim: async function (id, at) { if (state.notifiedAt) return false; state.notifiedAt = at; state.claims++; return true; },
    release: async function () { state.notifiedAt = null; state.releases++; },
    recordMessage: async function (id, m) { state.messages.push(m); }
  };
  return store;
}
function req(body, token, method) {
  var headers = { "content-type": "application/json" };
  if (token !== null) headers.authorization = "Bearer " + (token === undefined ? TOKEN : token);
  return new Request("https://example.test/raffle/notify", { method: method || "POST", headers: headers, body: method === "GET" ? undefined : JSON.stringify(body) });
}
async function withFetch(impl, fn) {
  var saved = globalThis.fetch;
  var calls = [];
  globalThis.fetch = async function (url, init) { calls.push({ url: String(url), init: init }); return impl(url, init); };
  try { await fn(calls); } finally { globalThis.fetch = saved; }
}
var good = { entryId: ID, roundDate: "2026-12-11" };

test("auth: missing server token fails closed, bad token is 401, GET is 405", async function () {
  assert.equal((await handleNotify(req(good), {}, fakeStore())).status, 503);
  assert.equal((await handleNotify(req(good, "wrong"), { RAFFLE_ADMIN_TOKEN: TOKEN }, fakeStore())).status, 401);
  assert.equal((await handleNotify(req(good, null), { RAFFLE_ADMIN_TOKEN: TOKEN }, fakeStore())).status, 401);
  assert.equal((await handleNotify(req(good, undefined, "GET"), { RAFFLE_ADMIN_TOKEN: TOKEN }, fakeStore())).status, 405);
});

test("validation: bad id and bad round are 400, unconfirmed winner is 404", async function () {
  var env = { RAFFLE_ADMIN_TOKEN: TOKEN };
  assert.equal((await handleNotify(req({ entryId: "x", roundDate: "2026-12-11" }), env, fakeStore())).status, 400);
  assert.equal((await handleNotify(req({ entryId: ID, roundDate: "2026-12-08" }), env, fakeStore())).status, 400);
  var none = fakeStore(); none.findWinner = async function () { return null; };
  assert.equal((await handleNotify(req(good), env, none)).status, 404);
});

test("no RESEND_API_KEY: dry run returns the rendered email, sends and records nothing", async function () {
  var store = fakeStore();
  await withFetch(async function () { throw new Error("must not call fetch"); }, async function (calls) {
    var res = await handleNotify(req(good), { RAFFLE_ADMIN_TOKEN: TOKEN }, store);
    var data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.status, "dry_run");
    assert.equal(data.reason, "no_api_key");
    assert.equal(data.to, "maya@example.com");
    assert.equal(data.from, DEFAULT_FROM);
    assert.match(data.text, /Maya Chen/);
    assert.match(data.html, /muShenzhen enamel mug/);
    assert.equal(calls.length, 0);
    assert.equal(store.state.claims, 0);
  });
});

test("local preview never sends even if a key is present, and only finds confirmed winners", async function () {
  var sim = createSimStore([{ id: "preview-01", event: "mushenzhen-2026", name: "Maya Chen", email: "maya.chen.preview@example.com", optedIn: true, deleted: false, photoUrl: "assets/demo/diary.jpg", createdAt: "2026-12-01T14:20:00+08:00" }]);
  var env = { RAFFLE_ADMIN_TOKEN: TOKEN, RESEND_API_KEY: "re_fake", LOCAL_PREVIEW: true };
  var body = { entryId: "preview-01", roundDate: "2026-12-11" };
  await withFetch(async function () { throw new Error("must not call fetch"); }, async function () {
    // Not confirmed yet: the notify endpoint cannot find a winner.
    assert.equal((await handleNotify(req(body), env, sim)).status, 404);
    // Staff confirm through the admin route, then notify finds the winner.
    var confirm = await handleAdmin(new Request("https://example.test/raffle/admin/confirm", { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body: JSON.stringify(body) }), env, sim);
    assert.equal(confirm.status, 200);
    var res = await handleNotify(req(body), env, sim);
    var data = await res.json();
    assert.equal(data.status, "dry_run");
    assert.equal(data.reason, "local_preview");
    assert.equal(data.to, "maya.chen.preview@example.com");
  });
});

test("send: calls Resend once with the key, then a second request does not send again", async function () {
  var store = fakeStore();
  var env = { RAFFLE_ADMIN_TOKEN: TOKEN, RESEND_API_KEY: "re_test_key", RAFFLE_FROM: "muShenzhen <raffle@example.test>" };
  await withFetch(async function () { return new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }); }, async function (calls) {
    var first = await (await handleNotify(req(good), env, store)).json();
    assert.equal(first.status, "sent");
    assert.equal(first.messageId, "msg_1");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[0].init.headers.authorization, "Bearer re_test_key");
    assert.equal(calls[0].init.headers["idempotency-key"], "raffle-winner-w1");
    var sent = JSON.parse(calls[0].init.body);
    assert.deepEqual(sent.to, ["maya@example.com"]);
    assert.equal(sent.from, "muShenzhen <raffle@example.test>");
    assert.equal(store.state.messages[0], "msg_1");
    var second = await (await handleNotify(req(good), env, store)).json();
    assert.equal(second.status, "already_sent");
    assert.equal(calls.length, 1);
  });
});

test("send failure releases the claim and returns only redacted Resend diagnostics", async function () {
  var store = fakeStore();
  var env = { RAFFLE_ADMIN_TOKEN: TOKEN, RESEND_API_KEY: "re_test_key" };
  var failure = JSON.stringify({ name: "validation_error", message: "Bad address maya@example.com; check the from domain" });
  await withFetch(async function () { return new Response(failure, { status: 422, headers: { "content-type": "application/json" } }); }, async function () {
    var res = await handleNotify(req(good), env, store);
    var text = await res.text();
    var body = JSON.parse(text);
    assert.equal(res.status, 502);
    assert.equal(text.indexOf("maya@example.com"), -1);
    assert.equal(body.resendStatus, 422);
    assert.equal(body.resendCode, "validation_error");
    assert.equal(body.resendReason, "Bad address [redacted-email]; check the from domain");
    assert.equal(store.state.notifiedAt, null);
    assert.equal(store.state.releases, 1);
  });
});

test("dry run on an already-notified winner reports it and sends nothing", async function () {
  var store = fakeStore({ notifiedAt: "2026-12-11T10:00:00.000Z" });
  var env = { RAFFLE_ADMIN_TOKEN: TOKEN, RESEND_API_KEY: "re_test_key" };
  await withFetch(async function () { throw new Error("must not call fetch"); }, async function () {
    var data = await (await handleNotify(req({ entryId: ID, roundDate: "2026-12-11", dryRun: true }), env, store)).json();
    assert.equal(data.alreadySent, true);
    var live = await (await handleNotify(req(good), env, store)).json();
    assert.equal(live.status, "already_sent");
  });
});

test("email: both languages, escaped name, no remote images, dates", function () {
  assert.deepEqual(roundLabels("2026-12-11"), { zh: "2026 年 12 月 11 日", en: "11 Dec 2026" });
  assert.equal(roundLabels("nope"), null);
  var mail = renderWinnerEmail({ name: 'A <script>alert(1)</script> "B"', roundDate: "2026-12-17" });
  assert.equal(mail.html.indexOf("<script>"), -1);
  assert.equal(/<img|https?:\/\//i.test(mail.html), false);
  assert.match(mail.text, /OCT-LOFT C2/);
  assert.match(mail.text, /17 Dec 2026/);
  assert.match(mail.text, /2026 年 12 月 17 日/);
  assert.match(mail.html, /#DFFF2F/);
});
