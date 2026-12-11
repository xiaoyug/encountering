import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { DRAW_DATES, SUBJECT } from "./raffle-email.mjs";

var require = createRequire(import.meta.url);
var rules = require("./raffle/rules.js");

test("four draw rounds: 11, 15, 17 and 18 Dec, the same in the Worker and the admin page", function () {
  assert.deepEqual(rules.DRAW_DATES, ["2026-12-11", "2026-12-15", "2026-12-17", "2026-12-18"]);
  assert.deepEqual(DRAW_DATES, rules.DRAW_DATES);
});

test("windows chain: round 1 starts at the event start, each later round starts after the previous draw day", function () {
  var w1 = rules.windowFor("2026-12-11");
  var w2 = rules.windowFor("2026-12-15");
  var w3 = rules.windowFor("2026-12-17");
  assert.equal(w1.startInclusive, true);
  assert.equal(w1.startLabel, "2026-11-29 00:00");
  assert.equal(w2.startMs, w1.endMs);
  assert.equal(w3.startMs, w2.endMs);
  assert.equal(rules.windowFor("2026-12-18").startMs, w3.endMs);
  assert.equal(rules.windowFor("2026-12-07"), null, "the old 7 Dec round is gone");
  assert.equal(rules.windowFor("2026-12-10"), null);
  assert.equal(rules.windowFor("2026-12-13"), null);
  assert.equal(rules.windowFor("2026-12-16"), null);
});

test("which upload falls in which round (Asia/Shanghai)", function () {
  var w1 = rules.windowFor("2026-12-11");
  var w2 = rules.windowFor("2026-12-15");
  var w3 = rules.windowFor("2026-12-17");
  assert.equal(rules.inWindow("2026-11-29T00:00:00+08:00", w1), true);
  assert.equal(rules.inWindow("2026-12-08T10:00:00+08:00", w1), true, "uploads from the old 7 / 10 Dec span all count for round 1");
  assert.equal(rules.inWindow("2026-12-11T23:59:59+08:00", w1), true);
  assert.equal(rules.inWindow("2026-12-12T00:00:00+08:00", w1), false);
  assert.equal(rules.inWindow("2026-12-12T00:00:00+08:00", w2), true);
  assert.equal(rules.inWindow("2026-12-15T23:59:59+08:00", w2), true);
  assert.equal(rules.inWindow("2026-12-16T09:00:00+08:00", w3), true);
  assert.equal(rules.inWindow("2026-12-18T09:00:00+08:00", w3), false, "18 Dec uploads are not in the 17 Dec round");
  var w4 = rules.windowFor("2026-12-18");
  assert.equal(rules.inWindow("2026-12-17T23:59:59+08:00", w4), false);
  assert.equal(rules.inWindow("2026-12-18T00:00:00+08:00", w4), true, "18 Dec uploads count in the 18 Dec round");
  assert.equal(rules.inWindow("2026-12-18T23:59:59+08:00", w4), true);
  assert.equal(rules.inWindow("2026-12-19T00:00:00+08:00", w4), false);
});

test("prize is named 搪瓷杯 / enamel mug in visitor-facing copy; the email subject keeps its old wording", function () {
  var files = ["upload/index.html", "raffle/index.html", "app.js", "raffle-email.mjs"];
  files.forEach(function (f) {
    var text = readFileSync(new URL("./" + f, import.meta.url), "utf8");
    assert.equal(/马克杯/.test(text), false, f + " still says 马克杯");
  });
  var upload = readFileSync(new URL("./upload/index.html", import.meta.url), "utf8");
  assert.match(upload, /搪瓷杯/);
  assert.match(upload, /enamel mug/);
  assert.equal(SUBJECT, "[Photo Wall Raffle] You won a muShenzhen mug");
});

test("upload form: the four draw dates sit in the raffle intro, right after the enamel mug line; no separate email note", function () {
  var upload = readFileSync(new URL("./upload/index.html", import.meta.url), "utf8");
  assert.equal(/本次活动共 3 轮抽奖/.test(upload), false, "rounds note removed");
  assert.equal(/One winner is drawn in each of three rounds/.test(upload), false, "rounds note removed (EN)");
  assert.equal(/raffle-email-hint/.test(upload), false, "email note removed");
  assert.match(upload, /有机会获得 muShenzhen 搪瓷杯。抽奖结果将通过邮件通知（共 4 轮：12 月 11、15、17、18 日开奖），请填写常用邮箱。<br>/);
  assert.match(upload, /enamel mug\. We'll email you the raffle results \(4 draws: 11, 15, 17 and 18 Dec\), so please use an email address you check\.<\/p>/);
  var lead = upload.indexOf('class="card-lead"');
  var name = upload.indexOf('id="raffle-name"');
  assert.ok(lead > 0 && upload.indexOf("4 draws") > lead && upload.indexOf("4 draws") < name, "dates sit in the intro, above Name");
});
