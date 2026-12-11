/* Daily muShenzhen photo backup: Supabase → Google Drive.
 * Runs inside the existing Cloudflare Worker. No client or proxy changes.
 * Secrets are supplied only through Worker environment bindings.
 */
var SUPABASE_URL = "https://kqttuewfmvuuohvqbhel.supabase.co";
var EVENT_START_ISO = "2026-11-28T16:00:00.000Z"; // 2026-11-29 00:00 Asia/Shanghai
var SHANGHAI_OFFSET = 8 * 60 * 60 * 1000;
var DAY_MS = 24 * 60 * 60 * 1000;
var PAGE_SIZE = 1000;

export function sanitizeNickname(value) {
  var input = String(value == null ? "" : value).trim();
  input = input.replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, "_");
  var allowed = Array.from(input).filter(function (ch) {
    return /[\p{L}\p{N} _\-.]/u.test(ch);
  }).join("");
  var cleaned = allowed.replace(/[\s_]+/g, "_").replace(/^[_.]+|[_.]+$/g, "");
  return Array.from(cleaned).slice(0, 40).join("") || "anonymous";
}

function isoDayInShanghai(ms) {
  return new Date(ms + SHANGHAI_OFFSET).toISOString().slice(0, 10);
}

export function backupWindow(scheduledTime) {
  var ms = typeof scheduledTime === "number" ? scheduledTime : new Date(scheduledTime).getTime();
  if (!Number.isFinite(ms)) throw new Error("Invalid scheduled time");
  var isoDay = isoDayInShanghai(ms);
  var cutoffThis = Date.parse(isoDay + "T12:30:00.000Z");
  return {
    cutoffThis: cutoffThis,
    cutoffPrev: cutoffThis - DAY_MS,
    isoDay: isoDay,
    day: isoDay.replace(/-/g, "")
  };
}

export function folderForPhoto(createdAt) {
  var ms = new Date(createdAt).getTime();
  if (!Number.isFinite(ms)) throw new Error("Invalid photo timestamp");
  var win = backupWindow(ms);
  if (ms > win.cutoffThis) win = backupWindow(win.cutoffThis + DAY_MS);
  return win.day;
}

export function buildPhotoFilename(row) {
  var ms = new Date(row.created_at).getTime();
  if (!Number.isFinite(ms)) throw new Error("Invalid photo timestamp");
  var hhmm = new Date(ms + SHANGHAI_OFFSET).toISOString().slice(11, 16).replace(":", "");
  return sanitizeNickname(row.nickname) + "_" + hhmm + "_" + String(row.id).slice(0, 8) + ".jpg";
}

function shanghaiLabel(ms) {
  return new Date(ms + SHANGHAI_OFFSET).toISOString().slice(0, 19).replace("T", " ") + " Asia/Shanghai";
}

function csvCell(value) {
  return '"' + String(value == null ? "" : value).replace(/"/g, '""') + '"';
}

export function buildManifest(rows, results) {
  var lines = ["id,nickname,message,created_at,filename"];
  rows.forEach(function (row, index) {
    var result = results[index] || {};
    if (["uploaded", "existing"].indexOf(result.status) < 0) return;
    lines.push([
      row.id, row.nickname || "", row.message || "", row.created_at, result.filename
    ].map(csvCell).join(","));
  });
  return lines.join("\r\n") + "\r\n";
}

export function buildDailySummary(options) {
  var win = options.window;
  var rows = options.rows || [];
  var results = options.results || [];
  var uploaded = results.filter(function (r) { return r.status === "uploaded"; }).length;
  var existing = results.filter(function (r) { return r.status === "existing"; }).length;
  var failed = results.filter(function (r) { return ["failed", "missing"].indexOf(r.status) >= 0; }).length;
  var filled = rows.filter(function (r) { return String(r.nickname || "").trim().length > 0; }).length;
  var hours = {};
  var handles = {};

  rows.forEach(function (row) {
    var ms = new Date(row.created_at).getTime();
    var hour = new Date(ms + SHANGHAI_OFFSET).toISOString().slice(11, 13);
    hours[hour] = (hours[hour] || 0) + 1;
    var handle = String(row.nickname || "").trim();
    if (handle) handles[handle] = (handles[handle] || 0) + 1;
  });

  var lines = [
    "# " + win.day + " 照片墙上传汇总 / Photo wall upload summary",
    "",
    "Date: " + win.isoDay + " (" + win.day + "), Asia/Shanghai",
    "Window: after " + shanghaiLabel(win.cutoffPrev) + ", up to and including " + shanghaiLabel(win.cutoffThis),
    "Window (UTC): (" + new Date(win.cutoffPrev).toISOString() + ", " + new Date(win.cutoffThis).toISOString() + "]",
    "",
    "## Statistics",
    "",
    "- Total eligible photos uploaded in this window: " + rows.length,
    "- Newly copied to Drive in this run: " + uploaded,
    "- Skipped because already present in Drive: " + existing,
    "- Failed or missing photo files: " + failed,
    "- With a self-entered contact handle: " + filled,
    "- Anonymous (contact field empty): " + (rows.length - filled),
    "- Running event total as of this cutoff: " + options.runningTotal,
    "- First upload in this window: " + (rows.length ? shanghaiLabel(new Date(rows[0].created_at).getTime()) : "—"),
    "- Last upload in this window: " + (rows.length ? shanghaiLabel(new Date(rows[rows.length - 1].created_at).getTime()) : "—"),
    "",
    "## Uploads per hour (Asia/Shanghai)",
    ""
  ];

  var hourKeys = Object.keys(hours).sort();
  if (!hourKeys.length) lines.push("No eligible uploads in this window.");
  hourKeys.forEach(function (hour) {
    lines.push("- " + hour + ":00–" + String((Number(hour) + 1) % 24).padStart(2, "0") + ":00  " + hours[hour]);
  });

  lines.push("", "## Self-entered contact handles (not verified names)", "");
  var handleKeys = Object.keys(handles).sort(function (a, b) { return a.localeCompare(b); });
  if (!handleKeys.length) lines.push("No contact handles were entered.");
  handleKeys.forEach(function (handle) {
    lines.push("- " + handle + " — " + handles[handle] + " photo" + (handles[handle] === 1 ? "" : "s"));
  });
  lines.push("");
  return lines.join("\n");
}

function boolEnv(value) {
  return String(value).toLowerCase() === "true";
}

function supabaseHeaders(env, extra) {
  var key = env.SUPABASE_SERVICE_ROLE_KEY;
  return Object.assign({
    apikey: key,
    authorization: "Bearer " + key,
    "accept": "application/json"
  }, extra || {});
}

async function queryPhotos(env, lowerIso, upperIso, lowerInclusive) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Supabase service key is not configured");
  var output = [];
  var offset = 0;
  while (true) {
    var params = [
      "select=id,nickname,message,photo_url,event,deleted,created_at",
      "event=eq." + encodeURIComponent(env.BACKUP_EVENT || "mushenzhen-2026"),
      "deleted=eq.false",
      "created_at=" + (lowerInclusive ? "gte." : "gt.") + encodeURIComponent(lowerIso),
      "created_at=lte." + encodeURIComponent(upperIso),
      "order=created_at.asc"
    ];
    var res = await fetch(SUPABASE_URL + "/rest/v1/photos?" + params.join("&"), {
      headers: supabaseHeaders(env, {
        "Range-Unit": "items",
        "Range": offset + "-" + (offset + PAGE_SIZE - 1)
      })
    });
    if (!res.ok) throw new Error("Supabase photo query failed: HTTP " + res.status);
    var chunk = await res.json();
    if (!Array.isArray(chunk)) throw new Error("Supabase photo query returned an invalid response");
    output = output.concat(chunk);
    if (chunk.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return output;
}

async function runningEventTotal(env, cutoffThis) {
  var params = [
    "select=id",
    "event=eq." + encodeURIComponent(env.BACKUP_EVENT || "mushenzhen-2026"),
    "deleted=eq.false",
    "created_at=gte." + encodeURIComponent(EVENT_START_ISO),
    "created_at=lte." + encodeURIComponent(new Date(cutoffThis).toISOString())
  ];
  var res = await fetch(SUPABASE_URL + "/rest/v1/photos?" + params.join("&"), {
    method: "HEAD",
    headers: supabaseHeaders(env, { "Prefer": "count=exact", "Range-Unit": "items", "Range": "0-0" })
  });
  if (!res.ok) throw new Error("Supabase count query failed: HTTP " + res.status);
  var range = res.headers.get("content-range") || "";
  var match = range.match(/\/(\d+)$/);
  if (!match) throw new Error("Supabase count query omitted Content-Range");
  return Number(match[1]);
}

function base64Url(input) {
  var bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  var binary = "";
  for (var i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function serviceAccountToken(env) {
  var credentials = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  var tokenUri = credentials.token_uri || "https://oauth2.googleapis.com/token";
  var now = Math.floor(Date.now() / 1000);
  var header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  var claims = base64Url(JSON.stringify({
    iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/drive",
    aud: tokenUri,
    iat: now,
    exp: now + 3600
  }));
  var unsigned = header + "." + claims;
  var pem = String(credentials.private_key || "").replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  var der = Uint8Array.from(atob(pem), function (ch) { return ch.charCodeAt(0); });
  var key = await crypto.subtle.importKey(
    "pkcs8", der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false, ["sign"]
  );
  var signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  var assertion = unsigned + "." + base64Url(signature);
  var res = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: assertion
    })
  });
  if (!res.ok) throw new Error("Google service-account token exchange failed: HTTP " + res.status);
  var data = await res.json();
  if (!data.access_token) throw new Error("Google token response omitted access token");
  return data.access_token;
}

async function oauthToken(env) {
  var res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      refresh_token: env.GOOGLE_OAUTH_REFRESH_TOKEN,
      grant_type: "refresh_token"
    })
  });
  if (!res.ok) throw new Error("Google OAuth token refresh failed: HTTP " + res.status);
  var data = await res.json();
  if (!data.access_token) throw new Error("Google token response omitted access token");
  return data.access_token;
}

async function googleAccessToken(env) {
  if (env.GOOGLE_SERVICE_ACCOUNT_JSON) return serviceAccountToken(env);
  if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET && env.GOOGLE_OAUTH_REFRESH_TOKEN) return oauthToken(env);
  throw new Error("Google Drive authentication is not configured");
}

function driveClient(token) {
  async function api(url, init) {
    var options = Object.assign({}, init || {});
    options.headers = Object.assign({}, options.headers || {}, { authorization: "Bearer " + token });
    var res = await fetch(url, options);
    if (!res.ok) throw new Error("Google Drive request failed: HTTP " + res.status);
    return res;
  }

  async function listChildren(parentId) {
    var files = [];
    var pageToken = "";
    while (true) {
      var params = new URLSearchParams({
        q: "'" + parentId + "' in parents and trashed=false",
        fields: "nextPageToken,files(id,name,mimeType,size)",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        spaces: "drive"
      });
      if (pageToken) params.set("pageToken", pageToken);
      var data = await (await api("https://www.googleapis.com/drive/v3/files?" + params)).json();
      files = files.concat(data.files || []);
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return files;
  }

  async function createMetadata(name, mimeType, parentId) {
    var res = await api("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ name: name, mimeType: mimeType, parents: [parentId] })
    });
    return res.json();
  }

  async function findOrCreateFolder(parentId, name) {
    var files = await listChildren(parentId);
    var found = files.filter(function (file) {
      return file.name === name && file.mimeType === "application/vnd.google-apps.folder";
    })[0];
    return found || createMetadata(name, "application/vnd.google-apps.folder", parentId);
  }

  async function upload(name, bytes, mimeType, parentId) {
    var boundary = "photo-wall-" + crypto.randomUUID();
    var metadata = JSON.stringify({ name: name, parents: [parentId] });
    var body = new Blob([
      "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + metadata + "\r\n",
      "--" + boundary + "\r\nContent-Type: " + mimeType + "\r\n\r\n",
      bytes,
      "\r\n--" + boundary + "--\r\n"
    ]);
    var res = await api("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType", {
      method: "POST",
      headers: { "content-type": "multipart/related; boundary=" + boundary },
      body: body
    });
    return res.json();
  }

  async function replace(id, content, mimeType) {
    await api("https://www.googleapis.com/upload/drive/v3/files/" + encodeURIComponent(id) + "?uploadType=media&supportsAllDrives=true&fields=id,name", {
      method: "PATCH",
      headers: { "content-type": mimeType },
      body: content
    });
  }

  async function trash(id) {
    await api("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?supportsAllDrives=true", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trashed: true })
    });
  }

  async function upsertText(parentId, name, content, mimeType, files) {
    var matches = files.filter(function (file) { return file.name === name; });
    if (matches.length) {
      await replace(matches[0].id, content, mimeType);
      for (var i = 1; i < matches.length; i++) await trash(matches[i].id);
      return matches[0];
    }
    var created = await upload(name, content, mimeType, parentId);
    files.push(created);
    return created;
  }

  return {
    listChildren: listChildren,
    findOrCreateFolder: findOrCreateFolder,
    upload: upload,
    upsertText: upsertText
  };
}

function directPhotoUrl(value) {
  var url;
  try { url = new URL(value); } catch (err) { throw new Error("Invalid photo URL"); }
  if (url.protocol !== "https:") throw new Error("Unsupported photo URL protocol");
  if (url.hostname === "mufriends.mushenzhen.xyz" && url.pathname.indexOf("/proxy/storage/v1/object/public/photos/") === 0) {
    return SUPABASE_URL + url.pathname.slice(6) + url.search;
  }
  if (url.hostname === "kqttuewfmvuuohvqbhel.supabase.co" && url.pathname.indexOf("/storage/v1/object/public/photos/") === 0) {
    return url.toString();
  }
  throw new Error("Photo URL is outside the expected Supabase storage bucket");
}

function groupByDay(rows) {
  var groups = {};
  rows.forEach(function (row) {
    var day = folderForPhoto(row.created_at);
    if (!groups[day]) groups[day] = [];
    groups[day].push(row);
  });
  return groups;
}

function windowForDay(day) {
  var isoDay = day.slice(0, 4) + "-" + day.slice(4, 6) + "-" + day.slice(6, 8);
  return backupWindow(Date.parse(isoDay + "T12:30:00.000Z"));
}

async function sendFailureAlert(env, payload) {
  if (!env.BACKUP_ALERT_WEBHOOK) return;
  try {
    await fetch(env.BACKUP_ALERT_WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.error(JSON.stringify({ job: "photo-wall-backup", alert: "failed" }));
  }
}

export async function runPhotoWallBackup(env, options) {
  var opts = options || {};
  if (!boolEnv(env.BACKUP_ENABLED)) {
    console.log(JSON.stringify({ job: "photo-wall-backup", status: "disabled" }));
    return { status: "disabled" };
  }

  var mode = env.BACKUP_MODE === "backfill" ? "backfill" : "incremental";
  var dryRun = boolEnv(env.BACKUP_DRY_RUN);
  var clock = opts.cutoffIso || env.BACKUP_CUTOFF_ISO || opts.scheduledTime || Date.now();
  var win = backupWindow(clock);
  var totals = { found: 0, uploaded: 0, skipped: 0, failed: 0 };
  var allErrors = [];
  var startedAt = Date.now();

  console.log(JSON.stringify({
    job: "photo-wall-backup", status: "started", mode: mode, dryRun: dryRun,
    cutoffPrev: new Date(win.cutoffPrev).toISOString(), cutoffThis: new Date(win.cutoffThis).toISOString(),
    shanghaiWindow: shanghaiLabel(win.cutoffPrev) + " to " + shanghaiLabel(win.cutoffThis), day: win.day
  }));

  try {
    var lowerIso = new Date(mode === "backfill" ? Date.parse(EVENT_START_ISO) : win.cutoffPrev).toISOString();
    var rows = await queryPhotos(env, lowerIso, new Date(win.cutoffThis).toISOString(), mode === "backfill");
    var groups = groupByDay(rows);
    if (mode === "incremental" && !groups[win.day]) groups[win.day] = [];
    var days = Object.keys(groups).sort();
    var drive = dryRun ? null : driveClient(await googleAccessToken(env));

    for (var d = 0; d < days.length; d++) {
      var day = days[d];
      var dayRows = groups[day];
      var dayWin = windowForDay(day);
      var runningTotal = await runningEventTotal(env, dayWin.cutoffThis);
      var results = dayRows.map(function (row) {
        return { filename: buildPhotoFilename(row), status: dryRun ? "planned" : "pending", error: "" };
      });
      totals.found += dayRows.length;

      if (dryRun) {
        console.log(JSON.stringify({ job: "photo-wall-backup", day: day, plannedFiles: results.map(function (r) { return r.filename; }) }));
        console.log(buildDailySummary({ window: dayWin, rows: dayRows, results: results, runningTotal: runningTotal }));
        continue;
      }

      var folder = await drive.findOrCreateFolder(env.DRIVE_FOLDER_ID, day);
      var files = await drive.listChildren(folder.id);
      var existingNames = {};
      files.forEach(function (file) { existingNames[file.name] = true; });
      var dayErrors = [];

      for (var i = 0; i < dayRows.length; i++) {
        var row = dayRows[i];
        var result = results[i];
        if (!row.photo_url) {
          result.status = "missing";
          result.error = "Missing photo_url";
        } else if (existingNames[result.filename]) {
          result.status = "existing";
          totals.skipped++;
          continue;
        } else {
          try {
            var photoRes = await fetch(directPhotoUrl(row.photo_url));
            if (!photoRes.ok) throw new Error("Photo download failed: HTTP " + photoRes.status);
            var bytes = await photoRes.arrayBuffer();
            var created = await drive.upload(result.filename, bytes, "image/jpeg", folder.id);
            files.push(created);
            existingNames[result.filename] = true;
            result.status = "uploaded";
            totals.uploaded++;
            continue;
          } catch (err) {
            result.status = "failed";
            result.error = err.message || "Photo upload failed";
          }
        }
        totals.failed++;
        var errorItem = { id: row.id, filename: result.filename, error: result.error };
        dayErrors.push(errorItem);
        allErrors.push(errorItem);
        console.error(JSON.stringify({ job: "photo-wall-backup", day: day, id: row.id, filename: result.filename, error: result.error }));
      }

      var presentRows = [];
      var presentResults = [];
      results.forEach(function (result, index) {
        if (["uploaded", "existing"].indexOf(result.status) >= 0) {
          presentRows.push(dayRows[index]);
          presentResults.push(result);
        }
      });
      await drive.upsertText(folder.id, "manifest.csv", buildManifest(presentRows, presentResults), "text/csv; charset=utf-8", files);
      var summaryText = buildDailySummary({ window: dayWin, rows: dayRows, results: results, runningTotal: runningTotal });
      await drive.upsertText(folder.id, "_SUMMARY.md", summaryText, "text/markdown; charset=utf-8", files);
      var lastRun = {
        status: dayErrors.length ? "failed" : "success",
        timestamp: shanghaiLabel(Date.now()),
        cutoffPrev: new Date(dayWin.cutoffPrev).toISOString(),
        cutoffThis: new Date(dayWin.cutoffThis).toISOString(),
        shanghaiWindow: shanghaiLabel(dayWin.cutoffPrev) + " to " + shanghaiLabel(dayWin.cutoffThis),
        mode: mode,
        dryRun: false,
        counts: { found: dayRows.length, uploaded: results.filter(function (r) { return r.status === "uploaded"; }).length, skipped: results.filter(function (r) { return r.status === "existing"; }).length, failed: dayErrors.length },
        errors: dayErrors
      };
      await drive.upsertText(folder.id, "_LAST_RUN.json", JSON.stringify(lastRun, null, 2) + "\n", "application/json; charset=utf-8", files);
    }

    var status = allErrors.length ? "failed" : (dryRun ? "dry_run" : "success");
    var finish = {
      job: "photo-wall-backup", status: status, mode: mode, dryRun: dryRun,
      counts: totals, durationMs: Date.now() - startedAt
    };
    console.log(JSON.stringify(finish));
    if (allErrors.length) {
      await sendFailureAlert(env, { job: "photo-wall-backup", status: "failed", cutoffThis: new Date(win.cutoffThis).toISOString(), counts: totals, errors: allErrors.slice(0, 20) });
      throw new Error("Backup completed with " + allErrors.length + " photo failure(s)");
    }
    return { status: status, counts: totals, day: win.day };
  } catch (err) {
    console.error(JSON.stringify({ job: "photo-wall-backup", status: "failed", mode: mode, counts: totals, error: err.message || "Backup failed" }));
    if (!allErrors.length) {
      await sendFailureAlert(env, { job: "photo-wall-backup", status: "failed", cutoffThis: new Date(win.cutoffThis).toISOString(), counts: totals, error: err.message || "Backup failed" });
    }
    throw err;
  }
}
