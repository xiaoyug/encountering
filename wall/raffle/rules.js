/* muShenzhen 2026 raffle rules. Shared by the admin page (browser) and the Worker
 * (server-side checks when a winner is confirmed). Pure functions only.
 * Draw windows use Asia/Shanghai. The public wall only displays a published name.
 */
(function (root) {
  var EVENT = "mushenzhen-2026";
  var DRAW_DATES = ["2026-12-07", "2026-12-10", "2026-12-13", "2026-12-16"];
  var EVENT_START = "2026-11-29";

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
  }

  function shanghaiEndMs(dateStr) {
    return Date.parse(dateStr + "T23:59:59.999+08:00");
  }
  function shanghaiStartMs(dateStr) {
    return Date.parse(dateStr + "T00:00:00.000+08:00");
  }

  function windowFor(roundDate) {
    var index = DRAW_DATES.indexOf(roundDate);
    if (index < 0) return null;
    var startMs = index === 0
      ? shanghaiStartMs(EVENT_START)
      : shanghaiEndMs(DRAW_DATES[index - 1]);
    var startInclusive = index === 0;
    return {
      roundDate: roundDate,
      startMs: startMs,
      endMs: shanghaiEndMs(roundDate),
      startInclusive: startInclusive,
      startLabel: index === 0 ? EVENT_START + " 00:00" : DRAW_DATES[index - 1] + " 24:00",
      endLabel: roundDate + " 23:59"
    };
  }

  function inWindow(createdAt, win) {
    var t = Date.parse(createdAt);
    if (isNaN(t) || !win) return false;
    if (win.startInclusive) {
      if (t < win.startMs) return false;
    } else if (t <= win.startMs) {
      return false;
    }
    return t <= win.endMs;
  }

  function previousWinnerEmails(history, roundDate) {
    var emails = {};
    (history || []).forEach(function (row) {
      if (!row || !row.email) return;
      if (roundDate && row.roundDate >= roundDate) return;
      emails[String(row.email).trim().toLowerCase()] = true;
    });
    return emails;
  }

  function eligibilityReason(entry, win, prevEmails) {
    if (!entry) return "missing";
    if (entry.event !== EVENT) return "wrong-event";
    if (entry.deleted) return "deleted";
    if (!entry.optedIn) return "not-opted-in";
    if (!String(entry.name || "").trim()) return "no-name";
    if (!isValidEmail(entry.email)) return "no-email";
    if (!inWindow(entry.createdAt, win)) return "outside-window";
    var email = String(entry.email).trim().toLowerCase();
    if (prevEmails[email]) return "already-won";
    return "";
  }

  function eligibleEntries(entries, roundDate, history) {
    var win = windowFor(roundDate);
    var prev = previousWinnerEmails(history, roundDate);
    var pool = [];
    (entries || []).forEach(function (entry) {
      if (!eligibilityReason(entry, win, prev)) pool.push(entry);
    });
    pool.sort(function (a, b) {
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });
    var seen = {};
    var unique = [];
    pool.forEach(function (entry) {
      var email = String(entry.email).trim().toLowerCase();
      if (seen[email]) return;
      seen[email] = true;
      unique.push(entry);
    });
    return unique;
  }

  var api = {
    EVENT: EVENT,
    DRAW_DATES: DRAW_DATES,
    EVENT_START: EVENT_START,
    isValidEmail: isValidEmail,
    windowFor: windowFor,
    inWindow: inWindow,
    eligibilityReason: eligibilityReason,
    eligibleEntries: eligibleEntries
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MushenzhenRaffle = api;
})(typeof window !== "undefined" ? window : globalThis);
