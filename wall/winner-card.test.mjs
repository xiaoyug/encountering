import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const css = (html.match(/#winner-card \{[\s\S]*?\n  \}/) || [""])[0];

test("winner card: bottom-right, directly left of the QR, same height, 2px lime separator, no clicks", () => {
  const box = html.slice(html.indexOf('<div id="qr-box">'));
  const card = box.slice(0, box.indexOf('<div id="qr-part">'));
  assert.ok(card.includes('id="winner-card"'), "winner card is the first part inside the QR box");
  assert.ok(card.includes("本轮得主"));
  assert.ok(card.includes("This round's winner"));
  assert.ok(/<span class="wc-mug"[\s\S]*?<svg[^>]*stroke="#DFFF2F"/.test(card), "mug icon, lime outline");
  assert.match(html, /#qr-box \{ align-items: stretch; \}/);
  assert.match(app, /\$\("qr-box"\)\.style\.display = "flex";/);
  assert.match(css, /border-right: 2px solid var\(--accent\)/);
  assert.match(css, /width: 168px/);
  assert.match(css, /pointer-events: none/);
  // no published winner: the winner part takes no space, so the QR card is unchanged
  assert.match(css, /display: none;/);
  assert.match(html, /#winner-card\.show \{ display: flex; opacity: 1; \}/);
});

test("winner card: hidden while the winner popup is open, keeping its space so the QR does not jump", () => {
  assert.match(html, /body\.award-open #winner-card\.show \{ opacity: 0;/);
  assert.match(app, /awardOpen = true;\s*document\.body\.classList\.add\("award-open"\)/);
  assert.match(app, /awardOpen = false;\s*document\.body\.classList\.remove\("award-open"\)/);
});

test("corner winner card: fed by the published-winners read, newest first, max 3", () => {
  assert.match(app, /\.then\(function \(rows\) \{ renderWinnerCard\(rows\); announceWinners\(rows\); \}\)/);
  assert.match(app, /\.slice\(0, 3\)/);
  assert.match(app, /list\.slice\(1\)\.forEach/);
  assert.match(app, /function showSampleWinnerCard\(\) \{\s*if \(!wantsWinnerPreview\(\) \|\| raffleSimMode\(\)\) return;/);
  // the read stays behind raffleWinnersRead / localhost raffleSim
  assert.match(app, /function startWinnersPoll\(\) \{\s*if \(!raffleReadEnabled\(\)\) return;/);
});
