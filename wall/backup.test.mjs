import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeNickname,
  backupWindow,
  folderForPhoto,
  buildPhotoFilename,
  buildManifest,
  buildDailySummary
} from "./backup.js";

test("nickname sanitisation follows the Drive filename fixtures", function () {
  assert.equal(sanitizeNickname("Ada"), "Ada");
  assert.equal(sanitizeNickname(""), "anonymous");
  assert.equal(sanitizeNickname("   "), "anonymous");
  assert.equal(sanitizeNickname("Hello 🌟"), "Hello");
  assert.equal(sanitizeNickname("🌟🌟"), "anonymous");
  assert.equal(sanitizeNickname("Alice/Bob:hi"), "Alice_Bob_hi");
  assert.equal(sanitizeNickname("  Alice___  Bob  "), "Alice_Bob");
  assert.equal(sanitizeNickname("a\u0000b\u007fc"), "a_b_c");
  assert.equal(sanitizeNickname("李 小 明"), "李_小_明");
  assert.equal(sanitizeNickname("a".repeat(50)), "a".repeat(40));
  assert.equal(Array.from(sanitizeNickname("李".repeat(50))).length, 40);
});

test("20:30 Asia/Shanghai is the inclusive cutoff and folder boundary", function () {
  var win = backupWindow("2026-12-04T12:30:00.000Z");
  assert.equal(win.day, "20261204");
  assert.equal(win.cutoffPrev, Date.parse("2026-12-03T12:30:00.000Z"));
  assert.equal(win.cutoffThis, Date.parse("2026-12-04T12:30:00.000Z"));
  assert.equal(folderForPhoto("2026-12-04T12:29:59.000Z"), "20261204");
  assert.equal(folderForPhoto("2026-12-04T12:30:00.000Z"), "20261204");
  assert.equal(folderForPhoto("2026-12-04T12:30:01.000Z"), "20261205");
  assert.equal(folderForPhoto("2026-11-28T16:00:00.000Z"), "20261129");
});

test("photo filenames use Shanghai HHmm and the first 8 id characters", function () {
  assert.equal(buildPhotoFilename({ nickname: "Ada", created_at: "2026-12-04T11:05:33.000Z", id: "a1b2c3d4-e5f6-0000-0000-0000-000000000000" }), "Ada_1905_a1b2c3d4.jpg");
  assert.equal(buildPhotoFilename({ nickname: "", created_at: "2026-12-04T12:29:00.000Z", id: "a1b2c3d4-e5f6-0000-0000-0000-000000000000" }), "anonymous_2029_a1b2c3d4.jpg");
  assert.equal(buildPhotoFilename({ nickname: "   ", created_at: "2026-12-04T12:29:00.000Z", id: "a1b2c3d4-e5f6-0000-0000-0000-000000000000" }), "anonymous_2029_a1b2c3d4.jpg");
  assert.equal(buildPhotoFilename({ nickname: "Hello 🌟", created_at: "2026-12-04T01:00:01.000Z", id: "aaaaaaaa-e5f6-0000-0000-0000-000000000000" }), "Hello_0900_aaaaaaaa.jpg");
  assert.equal(buildPhotoFilename({ nickname: "🌟🌟", created_at: "2026-12-04T01:00:01.000Z", id: "aaaaaaaa-e5f6-0000-0000-0000-000000000000" }), "anonymous_0900_aaaaaaaa.jpg");
  assert.equal(buildPhotoFilename({ nickname: "Alice/Bob:hi", created_at: "2026-12-03T16:00:00.000Z", id: "bbbbbbbb-e5f6-0000-0000-0000-000000000000" }), "Alice_Bob_hi_0000_bbbbbbbb.jpg");
  assert.equal(buildPhotoFilename({ nickname: "a".repeat(50), created_at: "2026-12-04T04:00:00.000Z", id: "cccccccc-e5f6-0000-0000-0000-000000000000" }), "a".repeat(40) + "_1200_cccccccc.jpg");
});

test("manifest keeps raw handles and captions and omits failed or missing photos", function () {
  var rows = [
    { id: "a1b2c3d4-e5f6", nickname: 'Ada "A"', message: "hello,world", created_at: "2026-12-04T11:05:33.000Z" },
    { id: "bbbbbbbb-e5f6", nickname: "", message: "second line\nnext", created_at: "2026-12-04T12:00:00.000Z" },
    { id: "cccccccc-e5f6", nickname: "Broken", message: "not copied", created_at: "2026-12-04T12:01:00.000Z" }
  ];
  var results = [
    { filename: "Ada_1905_a1b2c3d4.jpg", status: "uploaded" },
    { filename: "anonymous_2000_bbbbbbbb.jpg", status: "existing" },
    { filename: "Broken_2001_cccccccc.jpg", status: "failed" }
  ];
  var manifest = buildManifest(rows, results);
  assert.match(manifest, /^id,nickname,message,created_at,filename\r\n/);
  assert.match(manifest, /"Ada ""A"""/);
  assert.match(manifest, /"hello,world"/);
  assert.match(manifest, /"second line\nnext"/);
  assert.doesNotMatch(manifest, /Broken/);
  assert.equal(manifest.trim().split("\r\n").length, 3);
});

test("daily summary contains all required statistics and distinct raw handles", function () {
  var rows = [
    { id: "aaaaaaaa", nickname: "Ada", message: "one", created_at: "2026-12-04T10:59:00.000Z" },
    { id: "bbbbbbbb", nickname: "Ada", message: "two", created_at: "2026-12-04T11:05:00.000Z" },
    { id: "cccccccc", nickname: "  ", message: "three", created_at: "2026-12-04T11:10:00.000Z" },
    { id: "dddddddd", nickname: "小明", message: "four", created_at: "2026-12-04T12:00:00.000Z" }
  ];
  var results = [
    { status: "uploaded" }, { status: "existing" }, { status: "uploaded" }, { status: "existing" }
  ];
  var text = buildDailySummary({ window: backupWindow("2026-12-04T12:30:00.000Z"), rows: rows, results: results, runningTotal: 42 });
  assert.match(text, /20261204 照片墙上传汇总 \/ Photo wall upload summary/);
  assert.match(text, /after 2026-12-03 20:30:00 Asia\/Shanghai/);
  assert.match(text, /\(2026-12-03T12:30:00\.000Z, 2026-12-04T12:30:00\.000Z\]/);
  assert.match(text, /Total eligible photos uploaded in this window: 4/);
  assert.match(text, /Newly copied to Drive in this run: 2/);
  assert.match(text, /Skipped because already present in Drive: 2/);
  assert.match(text, /With a self-entered contact handle: 3/);
  assert.match(text, /Anonymous \(contact field empty\): 1/);
  assert.match(text, /Running event total as of this cutoff: 42/);
  assert.match(text, /18:00–19:00  1/);
  assert.match(text, /19:00–20:00  2/);
  assert.match(text, /20:00–21:00  1/);
  assert.match(text, /First upload in this window: 2026-12-04 18:59:00 Asia\/Shanghai/);
  assert.match(text, /Last upload in this window: 2026-12-04 20:00:00 Asia\/Shanghai/);
  assert.match(text, /Self-entered contact handles \(not verified names\)/);
  assert.match(text, /Ada — 2 photos/);
  assert.match(text, /小明 — 1 photo/);
  assert.equal((text.match(/Ada —/g) || []).length, 1);
  assert.doesNotMatch(text, /anonymous —/);
});

test("empty daily summary still reports the full window and zero totals", function () {
  var text = buildDailySummary({ window: backupWindow("2026-12-04T12:30:00.000Z"), rows: [], results: [], runningTotal: 0 });
  assert.match(text, /Total eligible photos uploaded in this window: 0/);
  assert.match(text, /No eligible uploads in this window/);
  assert.match(text, /No contact handles were entered/);
});
