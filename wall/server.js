/* 极简静态文件服务器，仅用于本地预览。
 * 支持 --port / --host 参数（Kimi Work 预览会传入），默认 7100 端口。
 * 部署到 Cloudflare Pages 时不需要这个文件。
 */
var http = require("http");
var fs = require("fs");
var path = require("path");

function arg(name, def) {
  var i = process.argv.indexOf("--" + name);
  if (i > -1 && process.argv[i + 1]) return process.argv[i + 1];
  var eq = process.argv.find(function (a) { return a.indexOf("--" + name + "=") === 0; });
  if (eq) return eq.split("=")[1];
  return def;
}

var port = parseInt(process.env.PORT || arg("port", "7100"), 10);
var host = process.env.HOST || arg("host", "0.0.0.0");
var root = __dirname;

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mjs": "text/javascript; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2"
};

var scheduleReady = import("./schedule.mjs");
var notifyReady = import("./raffle-notify.mjs");
var adminReady = import("./raffle-admin.mjs");

// Local preview of the raffle routes. One in-memory "database" (the dummy entries)
// answers POST /raffle/notify, /raffle/admin/* and the wall's public winners read
// (/proxy/rest/v1/raffle_winners). Dry-run only: no RESEND_API_KEY and no Supabase
// key are ever passed in, and LOCAL_PREVIEW forces dry-run. Restart = clean slate.
var LOCAL_ADMIN_TOKEN = process.env.RAFFLE_ADMIN_TOKEN || "local-preview-token";
var simPromise = null;
function simStore() {
  if (!simPromise) {
    simPromise = adminReady.then(function (mod) {
      var entries = [];
      try { entries = JSON.parse(fs.readFileSync(path.join(root, "raffle", "dummy-entries.json"), "utf8")); } catch (err) { entries = []; }
      return mod.createSimStore(entries);
    });
  }
  return simPromise;
}
function readBody(req, cb) {
  var chunks = [];
  var size = 0;
  req.on("data", function (c) {
    size += c.length;
    if (size <= 4096) chunks.push(c);
  });
  req.on("end", function () { cb(Buffer.concat(chunks)); });
}
function sendResponse(res, response) {
  return response.text().then(function (text) {
    var out = {};
    response.headers.forEach(function (v, k) { out[k] = v; });
    res.writeHead(response.status, out);
    res.end(text);
  });
}
function localRaffle(req, res, which) {
  readBody(req, function (body) {
    Promise.all([notifyReady, adminReady, simStore()]).then(function (all) {
      var headers = new Headers();
      Object.keys(req.headers).forEach(function (k) { headers.set(k, String(req.headers[k])); });
      var request = new Request("http://127.0.0.1" + req.url, {
        method: req.method,
        headers: headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body
      });
      var env = { RAFFLE_ADMIN_TOKEN: LOCAL_ADMIN_TOKEN, LOCAL_PREVIEW: true };
      return which === "notify" ? all[0].handleNotify(request, env, all[2]) : all[1].handleAdmin(request, env, all[2]);
    }).then(function (response) { return sendResponse(res, response); })
      .catch(function () { res.writeHead(500); res.end(); });
  });
}
// Stand-in for the anon-key select on raffle_winners (published rows, public columns only).
function localPublicWinners(req, res) {
  simStore().then(function (store) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(store.publicWinners()));
  }).catch(function () { res.writeHead(500); res.end(); });
}

http.createServer(function (req, res) {
  var urlPath = decodeURIComponent(req.url.split("?")[0]);
  if (urlPath === "/events/now") {
    var query = req.url.indexOf("?") >= 0 ? req.url.slice(req.url.indexOf("?")) : "";
    scheduleReady.then(function (schedule) {
      var nowMs = schedule.parseNowParam(new URLSearchParams(query).get("now"), Date.now());
      fs.readFile(path.join(root, "schedule-sample.json"), function (err, buf) {
        if (err) { res.writeHead(500); res.end(); return; }
        var running = schedule.runningAt(schedule.normalizeList(JSON.parse(buf.toString())), nowMs);
        var body = JSON.stringify({ source: "sample", now: new Date(nowMs).toISOString(), events: running });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(body);
      });
    }).catch(function () { res.writeHead(500); res.end(); });
    return;
  }
  if (urlPath === "/raffle/notify") { localRaffle(req, res, "notify"); return; }
  if (urlPath.indexOf("/raffle/admin/") === 0) { localRaffle(req, res, "admin"); return; }
  if (urlPath === "/proxy/rest/v1/raffle_winners") { localPublicWinners(req, res); return; }
  if (urlPath === "/upload") {
    var q = req.url.indexOf("?") >= 0 ? req.url.slice(req.url.indexOf("?")) : "";
    res.writeHead(302, { Location: "/upload/" + q });
    res.end();
    return;
  }
  if (urlPath === "/upload/") urlPath = "/upload/index.html";
  if (urlPath === "/raffle") {
    var rq = req.url.indexOf("?") >= 0 ? req.url.slice(req.url.indexOf("?")) : "";
    res.writeHead(302, { Location: "/raffle/" + rq });
    res.end();
    return;
  }
  if (urlPath === "/raffle/") urlPath = "/raffle/index.html";
  if (urlPath === "/") urlPath = "/index.html";
  var file = path.join(root, path.normalize(urlPath));
  if (file.indexOf(root) !== 0) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404); res.end("Not found"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
    res.end(data);
  });
}).listen(port, host, function () {
  console.log("照片墙大屏预览: http://localhost:" + port + "/");
});
