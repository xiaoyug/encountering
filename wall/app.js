/* MuFriends 照片墙大屏 · 主逻辑
 * 视觉语言：mu 深圳海报 —— 白底、黑描边、硬投影、拍立得贴纸卡片、等宽字体胶囊
 * 数据源：Supabase（config 填了 supabase.url / anonKey 时）或内置 demo 模式
 */
(function () {
  var CFG = window.WALL_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var PALETTE = CFG.palette || ["#e23e3e", "#f7d708", "#2fa96b", "#e583b8", "#2e9bd6", "#7b5ea7", "#e8833a"];

  // ---------- 多活动：URL 带 ?e=slug 进入对应活动；不带则显示活动索引 ----------
  var EVENT_SLUG = (function () {
    var m = /[?&]e=([^&]+)/.exec(location.search);
    return m ? decodeURIComponent(m[1]) : "";
  })();
  if (EVENT_SLUG) $("event-editor").dataset.active = "1";   // 活动编辑表单只在活动页的管理模式出现

  // ---------- 顶栏：上海日期 + 官方 logo ----------
  // The black block is today's date in Asia/Shanghai. ?now= previews another day.
  function currentEventName(name) {
    var text = name ? String(name).trim() : "";
    if (!text) return CFG.eventName || "muShenzhen 2026";
    return text;
  }
  var scheduleApplied = false;
  function setEventTitle(text) {
    var block = $("date-block");
    var raw = text || "";
    var cut = raw.indexOf(" / ");
    var shown = cut === -1 ? raw : raw.slice(0, cut) + "\n" + raw.slice(cut + 3);
    if (Array.from(shown).length > 180) shown = Array.from(shown).slice(0, 180).join("") + "…";
    block.textContent = shown;
    block.title = raw;
  }
  function renderCurrentEventName(name) {
    if (scheduleApplied) return;
    setEventTitle(currentEventName(name));
  }
  function wallNowMs() {
    var nowValue = "";
    var match = /[?&]now=([^&]+)/.exec(location.search);
    if (match) nowValue = decodeURIComponent(match[1]);
    var schedule = window.MushenzhenSchedule;
    if (schedule && schedule.parseNowParam) return schedule.parseNowParam(nowValue, Date.now());
    if (!nowValue) return Date.now();
    var ms = Date.parse(String(nowValue).trim().replace(" ", "+"));
    return isNaN(ms) ? Date.now() : ms;
  }
  function loadScheduleName() {
    var when = new Date(wallNowMs());
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "numeric",
      day: "numeric"
    }).formatToParts(when);
    var map = {};
    for (var i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
    var year = map.year;
    var monthNum = String(parseInt(map.month, 10));
    var dayNum = String(parseInt(map.day, 10));
    var en = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "short",
      day: "numeric"
    }).format(when);
    // English first. Spaces around 年 / 月 / 日 as marked.
    var zh = year + " 年 " + monthNum + " 月 " + dayNum + " 日";
    scheduleApplied = true;
    setEventTitle(en + " /\n" + zh);
  }
  function renderSlogan(text) {
    var pill = $("slogan-pill");
    if (!pill) return;
    if (text) { pill.textContent = text; pill.style.display = "inline-block"; }
    else { pill.style.display = "none"; }
  }
  var knownSlug = CFG.eventSlug || "mushenzhen-2026";
  if (!EVENT_SLUG || EVENT_SLUG === knownSlug) {
    renderCurrentEventName(CFG.eventName || "照片墙");
    renderSlogan(CFG.slogan || CFG.eventLine || "");
  } else {
    renderCurrentEventName("");
    renderSlogan("");
  }

  var logoSrc = CFG.logoUrl || window.WALL_LOGO_BLACK || "";
  if (logoSrc) {
    var logo = $("logo");
    logo.src = logoSrc;
    logo.style.display = "block";
    logo.onerror = function () { logo.style.display = "none"; };
  }

  // One small accent mark. Not a second logo, and not a grey star.
  var spark = document.createElement("div");
  spark.className = "spark";
  spark.textContent = "✳";
  spark.style.color = "#DFFF2F";
  spark.style.fontSize = "16px";
  spark.style.left = "58%";
  spark.style.top = "14%";
  document.body.appendChild(spark);

  // ---------- 右下角上传二维码（带活动参数，来宾扫码直达对应活动的上传页）----------
  if (CFG.uploadUrl && window.QRCode) {
    var qrText = CFG.uploadUrl;
    if (EVENT_SLUG) qrText += (qrText.indexOf("?") >= 0 ? "&" : "?") + "e=" + encodeURIComponent(EVENT_SLUG);
    $("qr-box").style.display = "block";
    new QRCode($("qr"), {
      text: qrText,
      width: 96, height: 96,
      colorDark: "#111111", colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
  }

  // ---------- 滚动引擎 ----------
  var wall = $("wall");
  var gap = CFG.gap == null ? 26 : CFG.gap;
  var cellTiltSeed = 0;
  var photoH = 160;
  var photoW = 213;
  var innerH = 142;
  var landscapeRows = Math.max(2, Math.min(4, CFG.rows || 2));

  function measureWall() {
    var box = wall.getBoundingClientRect();
    var pad = parseFloat(getComputedStyle(wall).paddingTop) + parseFloat(getComputedStyle(wall).paddingBottom);
    if (isNaN(pad)) pad = 0;
    return { width: box.width, height: box.height, pad: pad };
  }
  // 16:9 venue TVs stay at CFG.rows (2). Square or taller wall areas get 3 rows.
  function desiredRowCount() {
    var m = measureWall();
    var w = m.width || 1;
    var h = m.height || 0;
    if (h / w >= 1) return 3;
    return landscapeRows;
  }
  function computePhotoH(count, wallH, wallPad) {
    // Row box is photoH + 28 for tilt and the hard shadow. Size cards so
    // every row fits inside the padded wall; bottom padding is the breathing
    // room so captions are not clipped at the screen edge.
    var rowChrome = 28;
    var slot = Math.floor((wallH - wallPad) / Math.max(1, count));
    var h = CFG.photoHeight > 0 ? CFG.photoHeight : slot - rowChrome;
    return Math.max(160, h);
  }
  function applyMeasuredSizes() {
    var m = measureWall();
    var count = Math.max(1, rows.length || desiredRowCount());
    photoH = computePhotoH(count, m.height, m.pad);
    photoW = Math.round(photoH * 4 / 3);
    innerH = photoH - 18;
  }

  // 按图片真实比例修正显示宽度（竖版「遇」卡片完整展示，不被裁切）
  function clipCaption(text) {
    var chars = Array.from(String(text || "").trim());
    if (!chars.length) return "";
    if (chars.length <= 25) return chars.join("");
    return chars.slice(0, 25).join("") + "…";
  }
  function fitImg(img) {
    if (img.naturalWidth && img.naturalHeight) {
      var ratio = img.naturalWidth / img.naturalHeight;
      ratio = Math.max(0.45, Math.min(7 / 5, ratio));
      var h = parseFloat(img.style.height) || innerH;
      var w = Math.round(h * ratio);
      img.style.width = w + "px";
      img.style.objectFit = "contain";
    }
  }

  var Order = window.MushenzhenOrder;

  function Row(dir) {
    this.el = document.createElement("div");
    this.el.className = "row";
    this.el.style.height = (photoH + 28) + "px";  // 倾斜和硬投影留位
    this.el.style.paddingLeft = "12px";           // 给左倾卡片留位
    this.dir = dir;
    this.offset = 0;
    wall.appendChild(this.el);
  }

  // One wall card for one photo. Every card is its own element, so a row can show
  // any photo in any order and removing a photo only drops its own cards.
  function makeCell(item) {
    var cell = document.createElement("div");
    cell.className = "cell";
    cell.style.height = photoH + "px";
    cell.style.marginRight = gap + "px";
    cell.style.setProperty("--tilt", (((cellTiltSeed++ * 37) % 5) - 2) * 0.9 + "deg");
    cell.dataset.pid = item.id;

    // 宽度跟随图片真实比例：竖版「遇」卡片完整展示，不被裁切
    var caption = clipCaption(item.message);
    var imgH = caption ? Math.max(40, innerH - 26) : innerH;
    var img = document.createElement("img");
    img.src = item.url;
    img.alt = caption;
    img.style.height = imgH + "px";
    img.style.width = Math.round(imgH * 4 / 3) + "px";
    fitImg(img);
    img.addEventListener("load", function () {
      fitImg(img);
      scheduleTopUp();
    });
    // 加载失败重试 3 次，仍失败则从墙上移除，避免留破图框
    var fails = 0;
    img.addEventListener("error", function () {
      fails++;
      if (fails <= 3) {
        setTimeout(function () { img.src = item.url; }, 1500 * fails);
      } else {
        dropFromWall(item.id);
      }
    });
    cell.appendChild(img);
    if (caption) {
      var cap = document.createElement("div");
      cap.className = "cap";
      cap.textContent = caption;
      cell.appendChild(cap);
    }

    var del = document.createElement("div");
    del.className = "del";
    del.textContent = "✕";
    del.title = "删除这张照片 · Delete";
    cell.appendChild(del);
    return cell;
  }

  function albumIds() {
    return albumItems.map(function (item) { return item.id; });
  }

  // A row is whole cycles of the album, so the wrap-around seam is
  // "previous photo -> next photo", never the same photo twice (album >= 2).
  Row.prototype.appendCycle = function (startIdx) {
    var n = albumItems.length;
    for (var k = 0; k < n; k++) this.el.appendChild(makeCell(albumItems[(startIdx + k) % n]));
  };

  // Rebuild this row from the album. Row r starts at album index r % n, so
  // neighbouring rows begin on different photos (A,B,A,B / B,A,B,A).
  Row.prototype.rebuild = function (rowIndex) {
    while (this.el.firstChild) this.el.removeChild(this.el.firstChild);
    // A right-moving row (dir 1) must not start above zero: the scroller would jump a
    // whole card to the left and hide the card meant to be first. Start just below.
    this.offset = this.dir === 1 ? -0.001 : 0;
    this.el.style.transform = "";
    if (!albumItems.length) return;
    this.appendCycle(Order.startIndex(rowIndex, albumItems.length));
    this.topUp();
  };

  // Cover the viewport by appending whole cycles that continue after the row's
  // last card, so the cyclic order survives scrolling (which rotates the cards).
  Row.prototype.topUp = function () {
    var n = albumItems.length;
    if (!n) return;
    var view = wall.clientWidth || window.innerWidth;
    var guard = 0;
    while (this.contentWidth() < view + 48 && guard < 40) {
      var last = this.el.lastElementChild;
      var start = last ? Order.indexAfter(albumIds(), last.dataset.pid) : 0;
      this.appendCycle(start);
      guard++;
    }
  };

  var topUpPending = false;
  function scheduleTopUp() {
    if (topUpPending) return;
    topUpPending = true;
    requestAnimationFrame(function () {
      topUpPending = false;
      if (typeof rows !== "undefined") rows.forEach(function (r) { r.topUp(); });
    });
  }

  Row.prototype.contentWidth = function () {
    var w = 0;
    for (var c = this.el.firstElementChild; c; c = c.nextElementSibling) w += c.offsetWidth + gap;
    return w;
  };
  Row.prototype.tick = function (dt) {
    var speed = (CFG.speed || 42) * dt;
    var first = this.el.firstElementChild;
    if (!first) return;
    var total = this.contentWidth();
    var view = wall.clientWidth || window.innerWidth;
    // Enough unique photos to cover the screen: recycle the single copy.
    // Too few: slide the short row across and bring it back from the other side.
    if (total >= view) {
      if (this.dir === -1) {
        this.offset -= speed;
        var w = first.offsetWidth + gap;
        if (this.offset <= -w) { this.el.appendChild(first); this.offset += w; }
      } else {
        if (this.offset > 0) this.offset = -(first.offsetWidth + gap);
        this.offset += speed;
        if (this.offset >= 0) {
          var last = this.el.lastElementChild;
          var wl = last.offsetWidth + gap;
          this.el.insertBefore(last, first);
          this.offset -= wl;
        }
      }
    } else if (this.dir === -1) {
      this.offset -= speed;
      if (total > 0 && this.offset <= -total) this.offset = view;
    } else {
      this.offset += speed;
      if (total > 0 && this.offset >= view) this.offset = -total;
    }
    this.el.style.transform = "translateX(" + this.offset + "px)";
  };

  function resizeCell(cell) {
    cell.style.height = photoH + "px";
    cell.style.marginRight = gap + "px";
    var caption = cell.querySelector(".cap");
    var imgH = caption ? Math.max(40, innerH - 26) : innerH;
    var img = cell.querySelector("img");
    if (!img) return;
    img.style.height = imgH + "px";
    img.style.width = Math.round(imgH * 4 / 3) + "px";
    fitImg(img);
  }
  function applyCardSizes() {
    for (var i = 0; i < rows.length; i++) {
      rows[i].el.style.height = (photoH + 28) + "px";
      var cells = rows[i].el.querySelectorAll(".cell");
      for (var j = 0; j < cells.length; j++) resizeCell(cells[j]);
    }
  }
  function relayoutWall() {
    var m = measureWall();
    if (!m.width || !m.height) return;
    var nextCount = desiredRowCount();
    var nextH = computePhotoH(nextCount, m.height, m.pad);
    var widthOnly = nextCount === rows.length && nextH === photoH;
    if (widthOnly) {
      rows.forEach(function (r) { r.topUp(); });
      return;
    }
    photoH = nextH;
    photoW = Math.round(photoH * 4 / 3);
    innerH = photoH - 18;
    // 2 <-> 3 rows: add or drop a row. The album is kept; a new row starts at its own
    // offset (row r at album index r) and existing rows are left as they are.
    while (rows.length < nextCount) {
      var added = new Row(rows.length % 2 === 0 ? -1 : 1);
      rows.push(added);
      added.rebuild(rows.length - 1);
    }
    while (rows.length > nextCount) {
      var gone = rows.pop();
      if (gone.el && gone.el.parentNode) gone.el.parentNode.removeChild(gone.el);
    }
    applyCardSizes();
    rows.forEach(function (r) { r.topUp(); });
    lastT = performance.now();
  }

  var rows = [];
  applyMeasuredSizes();
  var startCount = desiredRowCount();
  for (var i = 0; i < startCount; i++) rows.push(new Row(i % 2 === 0 ? -1 : 1));

  var lastT = performance.now();
  var resizeTimer = null;
  function scheduleRelayout() {
    lastT = performance.now();
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = null;
      relayoutWall();
    }, 180);
  }
  document.addEventListener("visibilitychange", function () { lastT = performance.now(); });
  window.addEventListener("resize", scheduleRelayout);
  window.addEventListener("orientationchange", scheduleRelayout);
  (function loop(now) {
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    for (var i = 0; i < rows.length; i++) rows[i].tick(dt);
    requestAnimationFrame(loop);
  })(lastT);

  // ---------- 照片集合管理 ----------
  // Same image, even with a different caption, is one photograph.
  function imageKey(url) {
    var u = String(url || "");
    if (!u) return "";
    if (u.slice(0, 5) === "data:") return u;
    var cut = u.search(/[?#]/);
    return cut === -1 ? u : u.slice(0, cut);
  }
  var seen = {};
  var seenUrls = {};
  // Unique photos in album order. Shuffled once when the wall loads, then stable;
  // a new upload goes to the end.
  var albumItems = [];

  function duplicateImage(item) {
    var key = imageKey(item && item.url);
    if (!key) return true;
    var owner = seenUrls[key];
    return !!(owner && owner !== item.id);
  }

  function claimItem(item) {
    if (!item || seen[item.id]) return false;
    if (duplicateImage(item)) { seen[item.id] = true; return false; }
    seen[item.id] = true;
    var key = imageKey(item.url);
    if (key) seenUrls[key] = item.id;
    return true;
  }

  function rebuildAllRows() {
    rows.forEach(function (r, i) { r.rebuild(i); });
  }

  // The first load: the whole batch is shuffled, then every row is laid out once.
  function addBatchToWall(items) {
    var fresh = [];
    items.forEach(function (item) { if (claimItem(item)) fresh.push(item); });
    if (!fresh.length) return;
    albumItems = albumItems.concat(Order.shuffle(fresh));
    rebuildAllRows();
    $("empty").style.display = "none";
  }

  // A later upload: appended to the album and inserted after the previous last photo
  // in every row, so no row ever shows the same photo twice in a row. While the
  // album is smaller than the row count the rows are simply laid out again, so the
  // stagger (row r starts at photo r) still holds.
  function addToWall(item) {
    if (!claimItem(item)) return;
    var before = albumItems.length;
    var prevLast = before ? albumItems[before - 1].id : null;
    albumItems.push(item);
    if (before < rows.length) {
      rebuildAllRows();
    } else {
      rows.forEach(function (r) {
        var cells = Array.prototype.slice.call(r.el.children).filter(function (c) { return c.dataset.pid === prevLast; });
        cells.forEach(function (c) { r.el.insertBefore(makeCell(item), c.nextSibling); });
        r.topUp();
      });
    }
    $("empty").style.display = "none";
  }

  // Take a photo out of the album and every row. The rest of each row stays one
  // cyclic run of the album.
  function dropFromWall(pid) {
    if (!albumItems.some(function (entry) { return entry.id === pid; })) return;
    var cells = wall.querySelectorAll('[data-pid="' + pid + '"]');
    for (var i = 0; i < cells.length; i++) cells[i].parentNode.removeChild(cells[i]);
    Object.keys(seenUrls).forEach(function (key) {
      if (seenUrls[key] === pid) delete seenUrls[key];
    });
    albumItems = albumItems.filter(function (entry) { return entry.id !== pid; });
    rows.forEach(function (r) { r.topUp(); });
  }

  function removePhoto(pid) {
    dropFromWall(pid);
    if (sb) {
      sb.from("photos").update({ deleted: true }).eq("id", pid)
        .then(function (res) { if (res.error) console.warn("云端删除失败", res.error); });
    }
  }

  // 删除按钮用事件代理，统一在 #wall 上处理点击
  wall.addEventListener("click", function (e) {
    var t = e.target;
    while (t && t !== wall && !(t.classList && t.classList.contains("del"))) t = t.parentNode;
    if (!t || t === wall) return;
    e.stopPropagation();
    var cell = t.parentNode;
    if (cell && cell.dataset && cell.dataset.pid) removePhoto(cell.dataset.pid);
  });

  // ---------- 新照片弹窗（排队播放）----------
  var popupQueue = [];
  var popping = false;

  function isAwardShowing() {
    return $("popup").classList.contains("award") && $("popup").classList.contains("show");
  }
  function enqueuePopup(item) {
    if (!item || seen[item.id] || duplicateImage(item)) {
      if (item && item.id) seen[item.id] = true;
      return;
    }
    var key = imageKey(item.url);
    if (key) seenUrls[key] = item.id;
    popupQueue.push(item);
    if (!popping && !isAwardShowing()) nextPopup();
  }
  function nextPopup() {
    if (isAwardShowing()) { popping = false; return; }
    var item = popupQueue.shift();
    if (!item) { popping = false; return; }
    popping = true;
    $("popup-img").src = item.url;
    $("popup-nick").textContent = (CFG.showNickname !== false && item.nickname) ? item.nickname : "";
    $("popup-msg").textContent = (CFG.showMessage !== false && item.message) ? item.message : "";
    $("popup").classList.add("show");
    setTimeout(function () {
      $("popup").classList.remove("show");
      addToWall(item);
      setTimeout(nextPopup, 350);
    }, CFG.popupMs || 2100);
  }

  // ---------- 管理模式：按 M 切换 ----------
  document.addEventListener("keydown", function (e) {
    if (e.key === "m" || e.key === "M") document.body.classList.toggle("managing");
  });

  // ---------- 数据源：Supabase ----------
  var sb = null;              // supabase client
  var statusEl = $("status");

  function startSupabase(cfg) {
    var script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
    script.onload = function () {
      sb = window.supabase.createClient(cfg.url, cfg.anonKey);
      statusEl.className = "ok";
      if (EVENT_SLUG) {
        // 活动模式：读活动信息（不存在则自动建档），然后只拉这个活动的照片
        loadEvent(EVENT_SLUG, function () {
          initialFetch();
          setInterval(pollNew, 5000);
        });
      } else {
        // 索引模式：列出所有活动
        showIndex();
      }
    };
    script.onerror = function () {
      statusEl.className = "err";
      console.warn("Supabase SDK 加载失败，进入 demo 模式");
      startDemo();
    };
    document.head.appendChild(script);
  }

  // ---------- 活动信息：读 events 表，slug 先行自动建档 ----------
  var currentEvent = null;

  function loadEvent(slug, next) {
    sb.from("events").select("*").eq("slug", slug).limit(1)
      .then(function (res) {
        var ev = res.data && res.data[0];
        if (ev) { applyEvent(ev); next(); return; }
        var now = new Date();
        var today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
        var known = slug === (CFG.eventSlug || "mushenzhen-2026");
        var row = {
          slug: slug,
          name: known ? (CFG.eventName || slug) : slug,
          date: known ? (CFG.eventDate || today) : today,
          slogan: ""
        };
        var host = location.hostname;
        if (host === "localhost" || host === "127.0.0.1") {
          applyEvent(row);
          next();
          return;
        }
        sb.from("events").insert(row).then(function (ins) {
          if (ins.error) console.warn("活动自动建档失败（不影响展示）", ins.error);
          applyEvent(row);
          next();
        });
      });
  }

  function applyEvent(ev) {
    currentEvent = ev;
    var known = ev.slug === (CFG.eventSlug || "mushenzhen-2026");
    var name = ev.name || "";
    if (!name || name === ev.slug) name = "";
    renderCurrentEventName(name);
    var line = ev.slogan || "";
    if (!line && known) line = CFG.eventLine || "";
    renderSlogan(line || ev.date || "");
    // 管理模式的活动编辑表单回填
    if ($("ee-name")) {
      $("ee-name").value = ev.name || "";
      $("ee-date").value = ev.date || "";
      $("ee-slogan").value = ev.slogan || "";
    }
  }

  // 管理模式：保存活动信息
  if ($("ee-save")) {
    $("ee-save").addEventListener("click", function () {
      if (!sb || !EVENT_SLUG) return;
      var row = {
        name: $("ee-name").value.trim(),
        date: $("ee-date").value,
        slogan: $("ee-slogan").value.trim()
      };
      sb.from("events").update(row).eq("slug", EVENT_SLUG).then(function (res) {
        var btn = $("ee-save");
        if (res.error) { btn.textContent = "保存失败，重试 · Failed"; console.warn(res.error); return; }
        applyEvent(Object.assign({ slug: EVENT_SLUG }, row));
        btn.textContent = "已保存 ✓ · Saved";
        setTimeout(function () { btn.textContent = "保存 · Save"; }, 2000);
      });
    });
  }

  // ---------- 活动索引页（不带 ?e= 时）----------
  function showIndex() {
    var idx = $("index");
    idx.style.display = "flex";
    sb.from("events").select("*").order("date", { ascending: false })
      .then(function (res) {
        var list = $("index-list");
        var events = res.data || [];
        if (res.error) { list.innerHTML = '<div class="idx-empty">读取失败，检查云端状态 · Failed to load</div>'; return; }
        if (!events.length) { list.innerHTML = '<div class="idx-empty">还没有活动 · No events yet</div>'; return; }
        events.forEach(function (ev) {
          var a = document.createElement("a");
          a.className = "idx-card";
          a.href = "?e=" + encodeURIComponent(ev.slug);
          a.innerHTML = '<div class="idx-name"></div><div class="idx-meta mono"></div>';
          a.querySelector(".idx-name").textContent = ev.name || ev.slug;
          a.querySelector(".idx-meta").textContent = (ev.date || "————") + " · " + ev.slug;
          list.appendChild(a);
        });
      });
  }

  var lastTime = null;   // 已取到的最新 created_at

  function toItem(row) {
    return {
      id: row.id,
      url: row.photo_url || "",
      nickname: row.nickname || "",
      message: row.message || "",
      createdAt: row.created_at
    };
  }

  function initialFetch() {
    sb.from("photos")
      .select("id,nickname,message,photo_url,event,deleted,created_at")
      .eq("deleted", false)
      .eq("event", EVENT_SLUG)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(function (res) {
        if (res.error) { statusEl.className = "err"; console.warn("初次拉取失败", res.error); return; }
        var items = (res.data || []).map(toItem).filter(function (it) { return it.url; }).reverse();
        if (items.length === 0) $("empty").style.display = "flex";
        addBatchToWall(items);
        if (res.data && res.data.length > 0) lastTime = res.data[0].created_at;
        else if (!lastTime) lastTime = new Date().toISOString();
      });
  }

  function pollNew() {
    if (!lastTime) return;
    sb.from("photos")
      .select("id,nickname,message,photo_url,event,deleted,created_at")
      .eq("deleted", false)
      .eq("event", EVENT_SLUG)
      .gt("created_at", lastTime)
      .order("created_at", { ascending: true })
      .limit(20)
      .then(function (res) {
        if (res.error) { statusEl.className = "err"; console.warn("轮询失败（会自动重试）", res.error); return; }
        statusEl.className = "ok";
        var fresh = (res.data || []).map(toItem).filter(function (it) { return it.url && !seen[it.id]; });
        fresh.forEach(enqueuePopup);   // 新照片：先弹窗，后入墙
        if (res.data && res.data.length > 0) lastTime = res.data[res.data.length - 1].created_at;
      });
  }

  // ---------- demo 模式：mu 海报配色 + 涂鸦小人剪影 ----------
  var FIGURES = [
    // 简笔小人：行走、挥手、坐下、骑车、跳跃（路径为 100x100 坐标系）
    function (x, c) { x.beginPath(); x.arc(50, 18, 10, 0, 7); x.fill(); x.fillRect(42, 28, 16, 34); x.fillRect(36, 60, 12, 32); x.fillRect(54, 60, 12, 32); x.fillRect(28, 30, 12, 8); x.fillRect(60, 30, 12, 8); },           // 站立
    function (x) { x.beginPath(); x.arc(50, 16, 10, 0, 7); x.fill(); x.save(); x.translate(50, 30); x.rotate(-0.2); x.fillRect(-8, 0, 16, 32); x.restore(); x.fillRect(30, 58, 11, 34); x.fillRect(56, 58, 11, 30); x.fillRect(60, 8, 9, 26); },  // 挥手
    function (x) { x.beginPath(); x.arc(58, 22, 10, 0, 7); x.fill(); x.save(); x.translate(44, 40); x.rotate(0.5); x.fillRect(-8, -6, 16, 30); x.restore(); x.fillRect(52, 50, 30, 10); x.fillRect(74, 56, 10, 28); },                            // 坐下
    function (x) { x.beginPath(); x.arc(52, 14, 9, 0, 7); x.fill(); x.save(); x.translate(48, 26); x.rotate(0.35); x.fillRect(-7, 0, 14, 28); x.restore(); x.beginPath(); x.arc(28, 78, 14, 0, 7); x.lineWidth = 6; x.strokeStyle = x.fillStyle; x.stroke(); x.beginPath(); x.arc(74, 78, 14, 0, 7); x.stroke(); x.fillRect(40, 52, 24, 8); } // 骑车
  ];

  function makeDemoPhoto(i) {
    var w = 480, h = 360;
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    var ctx = c.getContext("2d");
    var col = PALETTE[i % PALETTE.length];
    // 白底 + 顶部色条
    ctx.fillStyle = "#fbfaf5";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = col;
    ctx.fillRect(0, 0, w, 14);
    // 大号涂鸦小人
    ctx.fillStyle = col;
    ctx.save();
    ctx.translate(w / 2 - 90, h / 2 - 105);
    ctx.scale(1.8, 1.8);
    FIGURES[i % FIGURES.length](ctx);
    ctx.restore();
    // 等宽字体标注
    ctx.fillStyle = "#111";
    ctx.font = "700 26px Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("\\1// moment " + String(i + 1).padStart(2, "0"), w / 2, h - 34);
    // 角落星号
    ctx.font = "900 34px sans-serif";
    ctx.fillStyle = PALETTE[(i + 3) % PALETTE.length];
    ctx.fillText("✳", w - 42, 56);
    return c.toDataURL("image/jpeg", 0.88);
  }

  function startDemo() {
    var n = CFG.demoCount || 15;
    var batch = [];
    for (var i = 0; i < n; i++) batch.push({ id: "demo-" + i, url: makeDemoPhoto(i), nickname: "", message: "" });
    addBatchToWall(batch);
    var k = n;
    setInterval(function () {
      enqueuePopup({
        id: "demo-live-" + k,
        url: makeDemoPhoto(k),
        nickname: "mu 朋友 " + (k - n + 1),
        message: "demo 模式 · 模拟新上传"
      });
      k++;
    }, 12000);
  }

  // ---------- 只读演示：?demo=1 用本地海报，不连云端 ----------
  function isReadOnlyDemo() {
    return /[?&]demo=1(?:&|$)/.test(location.search);
  }
  function showFixedPopup(item) {
    $("popup-img").src = item.url;
    $("popup-nick").textContent = (CFG.showNickname !== false && item.nickname) ? item.nickname : "";
    $("popup-msg").textContent = (CFG.showMessage !== false && item.message) ? item.message : "";
    $("popup").classList.add("show", "review");
    $("popup-close").focus();
  }
  function startFixedDemo() {
    document.body.classList.add("demo");
    var posters = [
      { url: "assets/demo/focus.jpg", message: "记录正在创造的项目，把现场的过程留给后来的人再看一眼", nickname: "" },
      { url: "assets/demo/diary.jpg", message: "", nickname: "@joedoe (Instagram)" },
      { url: "assets/demo/rewards.jpg", message: "来领取特别奖励", nickname: "@joedoe (Instagram)" }
    ];
    // ?photos=N keeps only the first N posters (preview of a small album).
    var cap = /[?&]photos=(\d+)/.exec(location.search);
    if (cap) posters = posters.slice(0, Math.max(1, parseInt(cap[1], 10)));
    var byId = {};
    var batch = [];
    for (var s = 0; s < posters.length; s++) {
      var shot = posters[s];
      var item = {
        id: "demo-" + s,
        url: shot.url,
        message: shot.message,
        nickname: shot.nickname
      };
      byId[item.id] = item;
      batch.push(item);
    }
    addBatchToWall(batch);
    wall.addEventListener("click", function (e) {
      var t = e.target;
      if (t.classList && t.classList.contains("del")) return;
      while (t && t !== wall && !(t.classList && t.classList.contains("cell"))) t = t.parentNode;
      if (!t || t === wall) return;
      var item = byId[t.dataset.pid];
      if (item && !isAwardShowing()) showFixedPopup(item);
    });
  }

  // ---------- 抽奖得主通知：复用现有 #popup 灯箱，只显示姓名和照片，15 秒后自动关闭 ----------
  // 得主来自数据库：墙定时读已公布的得主（name、photo_url、round_date、published_at，
  // 匿名密钥只读得到这几列，没有邮箱）。每位得主在每块屏上只弹一次（id 记在 localStorage）。
  // 开关 CFG.raffleWinnersRead 默认 false：SQL 跑完之前线上完全不变。表或接口不存在时静默。
  // ?demo=1 / ?winner=1 仍然弹出示例得主 Alex Example，不连数据库。
  // 本机预览：加 ?raffleSim=1（只在 localhost / 127.0.0.1 生效）读本地服务器模拟的数据库。
  var RAFFLE_SHOWN_KEY = "mushenzhen-2026-raffle-shown";
  var RAFFLE_SAMPLE_NAME = "Alex Example";
  var RAFFLE_SAMPLE_PHOTO = "assets/demo/diary.jpg";
  var AWARD_CAPTION = "请到前台领取 muShenzhen 马克杯。\nPlease collect your muShenzhen mug at the front desk.";
  var RAFFLE_POLL_MS = 20000;
  var awardTimer = null;
  var awardOpen = false;

  function wantsWinnerPreview() {
    return /[?&](?:demo|winner)=1(?:&|$)/.test(location.search);
  }
  function raffleSimMode() {
    return /[?&]raffleSim=1(?:&|$)/.test(location.search) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  }
  function raffleReadEnabled() {
    if (EVENT_SLUG && EVENT_SLUG !== knownSlug) return false;
    return raffleSimMode() || CFG.raffleWinnersRead === true;
  }
  function shownWinners() {
    try {
      var list = JSON.parse(localStorage.getItem(RAFFLE_SHOWN_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }
  function markWinnersShown(ids) {
    var list = shownWinners();
    ids.forEach(function (id) { if (list.indexOf(id) < 0) list.push(id); });
    try { localStorage.setItem(RAFFLE_SHOWN_KEY, JSON.stringify(list.slice(-50))); } catch (err) {}
  }
  function safePhotoUrl(url) {
    var u = String(url || "").trim();
    return /^https:\/\//.test(u) || /^assets\//.test(u) ? u : "";
  }

  function closeAwardPopup() {
    if (awardTimer) {
      clearTimeout(awardTimer);
      awardTimer = null;
    }
    awardOpen = false;
    $("popup").classList.remove("show", "review", "award");
    if (popupQueue.length && !popping) setTimeout(nextPopup, 350);
  }
  function closePopup() {
    if ($("popup").classList.contains("award")) closeAwardPopup();
    else $("popup").classList.remove("show", "review", "award");
  }
  function showAward(name, photoUrl) {
    if (awardTimer) {
      clearTimeout(awardTimer);
      awardTimer = null;
    }
    awardOpen = true;
    $("popup-img").src = photoUrl || RAFFLE_SAMPLE_PHOTO;
    $("popup-img").alt = name;
    $("popup-nick").textContent = name;
    $("popup-msg").textContent = AWARD_CAPTION;
    $("popup").classList.add("show", "review", "award");
    awardTimer = setTimeout(closeAwardPopup, CFG.awardPopupMs || 15000);
  }
  // The sample winner for ?demo=1 / ?winner=1. Shown once per page load.
  function showSampleAward() {
    if (!wantsWinnerPreview() || raffleSimMode()) return;
    showAward(RAFFLE_SAMPLE_NAME, RAFFLE_SAMPLE_PHOTO);
  }

  function winnersUrl() {
    var base = raffleSimMode() ? location.origin + "/proxy" : String((CFG.supabase && CFG.supabase.url) || "");
    return base + "/rest/v1/raffle_winners?select=id,name,photo_url,round_date,published_at" +
      "&event=eq." + encodeURIComponent(knownSlug) +
      "&published_at=not.is.null&order=published_at.desc&limit=5";
  }
  // Announce the newest winner this screen has not shown yet. Older unshown ones are
  // marked shown without a popup, so a freshly opened screen does not replay history.
  function announceWinners(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    var shown = shownWinners();
    var fresh = rows.filter(function (r) {
      return r && r.id && String(r.name || "").trim() && r.published_at && shown.indexOf(r.id) < 0;
    });
    if (!fresh.length) return;
    // The wall is busy (a new-photo popup or a winner is on screen): try again next poll.
    if (awardOpen || popping || $("popup").classList.contains("show")) return;
    var newest = fresh[0];   // rows come newest first
    markWinnersShown(fresh.map(function (r) { return r.id; }));
    showAward(String(newest.name).trim(), safePhotoUrl(newest.photo_url));
  }
  function pollWinners() {
    var key = (CFG.supabase && CFG.supabase.anonKey) || "";
    fetch(winnersUrl(), { headers: { apikey: key, authorization: "Bearer " + key }, cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : []; })
      .then(announceWinners)
      .catch(function () { /* table or route not there yet: show nothing */ });
  }
  function startWinnersPoll() {
    if (!raffleReadEnabled()) return;
    setTimeout(pollWinners, 1500);
    setInterval(pollWinners, RAFFLE_POLL_MS);
  }
  $("popup").addEventListener("click", function (e) {
    if (e.target !== $("popup")) return;
    if (!$("popup").classList.contains("review") && !$("popup").classList.contains("award")) return;
    closePopup();
  });
  $("popup-close").addEventListener("click", function (e) {
    e.stopPropagation();
    closePopup();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (!$("popup").classList.contains("show")) return;
    if (!$("popup").classList.contains("review") && !$("popup").classList.contains("award")) return;
    closePopup();
  });

  // ---------- 启动 ----------
  // 调试钩子：控制台可手动加照片验证布局
  window.__wall = { add: addToWall, addBatch: addBatchToWall, popup: enqueuePopup, remove: removePhoto, rows: function () { return rows; }, album: function () { return albumIds(); } };

  var sbCfg = CFG.supabase || {};
  loadScheduleName();
  if (isReadOnlyDemo()) {
    startFixedDemo();
  } else if (sbCfg.url && sbCfg.anonKey) {
    startSupabase(sbCfg);
  } else {
    console.info("[照片墙] 未配置 Supabase，进入 demo 模式");
    startDemo();
  }
  showSampleAward();
  startWinnersPoll();
})();
