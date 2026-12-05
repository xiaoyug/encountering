/* Raffle admin. Reads real entries and writes winners through the staff-only Worker
 * routes (/raffle/admin/*, /raffle/notify), all behind RAFFLE_ADMIN_TOKEN.
 * The draw itself runs here in the browser with the shared rules (rules.js).
 * On the local preview server the same routes answer from an in-memory fake database. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var R = window.MushenzhenRaffle;
  var TOKEN_KEY = "mushenzhen-2026-raffle-admin-token";
  var isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  var selectedRound = R.DRAW_DATES[0];
  var state = { loaded: false, sim: false, entries: [], winners: [], truncated: false };
  var pending = null;
  var loadSeq = 0;

  function token() { return $("notify-token").value.trim(); }
  function photoSrc(entry) {
    var url = entry && entry.photoUrl ? String(entry.photoUrl) : "";
    if (!url) return "";
    return url.indexOf("assets/") === 0 ? "../" + url : url;
  }
  function formatWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(d);
  }

  function api(method, path, body) {
    var init = { method: method, headers: { authorization: "Bearer " + token() }, cache: "no-store" };
    if (body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(path, init).then(function (res) {
      return res.json().then(function (data) { return { status: res.status, data: data, json: true }; })
        .catch(function () { return { status: res.status, data: {}, json: false }; });
    });
  }

  // ---------- 状态提示 ----------
  function setDbStatus(msg, bad) {
    var el = $("db-status");
    el.textContent = msg || "";
    el.className = "meta" + (bad ? " bad" : "");
  }
  var NOT_READY_COPY = "数据库还没设置好：后台接口或抽奖表暂时不可用。请 Sunny 按 GUIDE-sunny.md 的步骤配置（运行 SQL、设置密钥、部署）。 / Database not set up yet: the raffle routes or tables are not available. Ask Sunny to follow GUIDE-sunny.md (run the SQL, set the secrets, deploy).";
  function describe(res) {
    var e = res.data && res.data.error;
    if (res.status === 401) return { text: "口令不对 / Wrong staff token.", bad: true };
    if (!res.json || res.status === 404 || e === "admin_token_not_configured" || e === "service_key_not_configured" || e === "db_not_ready") {
      return { text: NOT_READY_COPY + (e ? " (" + e + ")" : ""), bad: true };
    }
    if (e === "round_has_winner") return { text: "这一轮已经有得主了。 / This round already has a winner.", bad: true };
    if (e === "not_eligible") return { text: "这条报名不符合本轮条件，没有保存。 / That entry is not eligible for this round. Nothing was saved.", bad: true };
    if (e === "already_emailed") return { text: "已经给这位得主发过邮件，不能撤销。 / The email was already sent, so this winner cannot be retracted.", bad: true };
    if (e === "resend_rejected") return { text: "Resend 拒绝了这封邮件（状态 " + (res.data.resendStatus || "?") + "）。可以再试一次。 / Resend rejected the email (status " + (res.data.resendStatus || "?") + "). You can try again.", bad: true };
    return { text: "出错了：" + (e || res.status) + " / Something went wrong: " + (e || res.status), bad: true };
  }

  // ---------- 读取数据库 ----------
  function loadState() {
    var seq = ++loadSeq;
    pending = null;
    if (!token()) {
      state = { loaded: false, sim: false, entries: [], winners: [], truncated: false };
      setDbStatus("输入工作人员口令后，会加载这一轮的报名。 / Enter the staff token to load this round's entries.", false);
      render();
      return Promise.resolve();
    }
    setDbStatus("正在加载… / Loading…", false);
    return api("GET", "/raffle/admin/state?round=" + encodeURIComponent(selectedRound)).then(function (res) {
      if (seq !== loadSeq) return;
      if (!res.data || !res.data.ok) {
        state = { loaded: false, sim: false, entries: [], winners: [], truncated: false };
        var d = describe(res);
        setDbStatus(d.text, d.bad);
      } else {
        state = { loaded: true, sim: !!res.data.sim, entries: res.data.entries || [], winners: res.data.winners || [], truncated: !!res.data.truncated };
        setDbStatus(state.sim
          ? "已连接本地模拟数据库（假数据）。 / Connected to the simulated local database (fake data)."
          : "已连接数据库。 / Connected to the database." + (state.truncated ? " 报名超过 1000 条，只显示前 1000 条。 / More than 1000 entries: showing the first 1000." : ""), false);
      }
      render();
    }).catch(function () {
      if (seq !== loadSeq) return;
      state = { loaded: false, sim: false, entries: [], winners: [], truncated: false };
      setDbStatus("连不上服务器。 / Could not reach the server.", true);
      render();
    });
  }

  function winnerForRound(roundDate) {
    for (var i = 0; i < state.winners.length; i++) if (state.winners[i].roundDate === roundDate) return state.winners[i];
    return null;
  }

  // ---------- 轮次、报名列表 ----------
  function renderRounds() {
    var host = $("rounds");
    host.textContent = "";
    R.DRAW_DATES.forEach(function (date) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "round";
      btn.setAttribute("aria-pressed", date === selectedRound ? "true" : "false");
      var day = String(parseInt(date.slice(8), 10));
      btn.textContent = "12 月 " + day + " 日 / " + day + " Dec";
      btn.addEventListener("click", function () {
        selectedRound = date;
        loadState();
      });
      host.appendChild(btn);
    });
  }

  function renderEligible() {
    var win = R.windowFor(selectedRound);
    $("window-copy").textContent = "每一轮覆盖上一轮开奖日结束之后，到本轮开奖日（上海时间）当天结束。第一轮从 2026-11-29 00:00 起。 / Each round covers entries after the previous draw's end-of-day cutoff, up to the end of this draw date in Asia/Shanghai. The first round starts at 00:00 on 29 Nov 2026.";
    $("round-meta").textContent = "本轮时间窗 / Window: " + win.startLabel + " – " + win.endLabel + "（Asia/Shanghai）";

    var host = $("eligible-list");
    host.textContent = "";
    if (!state.loaded) {
      $("draw").disabled = true;
      return;
    }
    var published = winnerForRound(selectedRound);
    var eligible = R.eligibleEntries(state.entries, selectedRound, state.winners);
    if (!eligible.length) {
      var empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "这一轮没有有效报名。 / No eligible entries in this round.";
      host.appendChild(empty);
    } else {
      var table = document.createElement("table");
      table.innerHTML = "<thead><tr><th>照片 / Photo</th><th>姓名 / Name</th><th>邮箱 / Email</th><th>社交账号 / Handle</th><th>报名时间 / Entered</th></tr></thead>";
      var body = document.createElement("tbody");
      eligible.forEach(function (entry) {
        var tr = document.createElement("tr");
        var photoTd = document.createElement("td");
        if (entry.photoUrl) {
          var img = document.createElement("img");
          img.className = "thumb";
          img.src = photoSrc(entry);
          img.alt = entry.name;
          photoTd.appendChild(img);
        } else {
          photoTd.textContent = "—";
        }
        tr.appendChild(photoTd);
        [entry.name, entry.email, entry.socialHandle || "—", formatWhen(entry.createdAt)].forEach(function (value) {
          var td = document.createElement("td");
          td.textContent = value;
          tr.appendChild(td);
        });
        body.appendChild(tr);
      });
      table.appendChild(body);
      host.appendChild(table);
    }
    $("draw").disabled = !!published || !!pending || !eligible.length;
  }

  function renderPending() {
    var box = $("draw-result");
    var photo = $("drawn-photo");
    if (!pending) {
      box.hidden = true;
      $("drawn-name").textContent = "";
      $("drawn-detail").textContent = "";
      photo.removeAttribute("src");
      photo.alt = "";
      photo.hidden = true;
      return;
    }
    box.hidden = false;
    $("confirm").disabled = false;
    $("drawn-name").textContent = pending.name;
    var handle = pending.socialHandle ? " · " + pending.socialHandle : "";
    $("drawn-detail").textContent = pending.email + handle + " · 报名于 " + formatWhen(pending.createdAt) + " / entered " + formatWhen(pending.createdAt);
    if (pending.photoUrl) {
      photo.src = photoSrc(pending);
      photo.alt = pending.name;
      photo.hidden = false;
    } else {
      photo.removeAttribute("src");
      photo.alt = "";
      photo.hidden = true;
    }
  }

  // ---------- 已确认的得主 ----------
  function renderPublished() {
    var rows = state.winners;
    var box = $("published-box");
    var host = $("published-list");
    $("clear-all").hidden = !state.sim;
    if (!rows.length) {
      box.hidden = true;
      host.textContent = "";
      return;
    }
    box.hidden = false;
    var table = document.createElement("table");
    table.innerHTML = "<thead><tr><th>轮次 / Round</th><th>姓名 / Name</th><th>照片墙 / Wall</th><th>邮件 / Email</th></tr></thead>";
    var body = document.createElement("tbody");
    rows.forEach(function (row) {
      var tr = document.createElement("tr");
      [
        row.roundDate,
        row.name,
        row.publishedAt ? "已公布 " + formatWhen(row.publishedAt) + " / Published" : "已确认，未公布 / Confirmed, not published",
        row.notifiedAt ? "已发送 " + formatWhen(row.notifiedAt) + " / Sent" : "—"
      ].forEach(function (value) {
        var td = document.createElement("td");
        td.textContent = value;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
    host.textContent = "";
    host.appendChild(table);
    var current = winnerForRound(selectedRound);
    $("publish").hidden = !(current && !current.publishedAt);
    $("unpublish").disabled = !current || !!current.notifiedAt;
  }

  // ---------- 发送得主邮件（和公布到墙上是两个独立动作） ----------
  var emailKey = "";
  var emailSeq = 0;
  var emailLoaded = null;

  function setEmailStatus(msg, bad) {
    var el = $("email-status");
    el.textContent = msg || "";
    el.className = bad ? "bad" : "";
  }
  function callNotify(winner, dryRun) {
    return api("POST", "/raffle/notify", { entryId: winner.entryId, roundDate: winner.roundDate, dryRun: !!dryRun });
  }
  function showPreview(data) {
    emailLoaded = data;
    $("email-to").textContent = data.toName + " <" + data.to + ">";
    $("email-from").textContent = data.from;
    $("email-subject").textContent = data.subject;
    $("email-frame").srcdoc = data.html;
    $("email-text").textContent = data.text;
    var note = $("email-placeholders");
    if (data.placeholders && data.placeholders.length) {
      note.hidden = false;
      note.textContent = "待确认的占位 / Placeholders to confirm: " + data.placeholders.join("；");
    } else {
      note.hidden = true;
    }
  }
  function renderEmailCard() {
    var card = $("email-card");
    var winner = winnerForRound(selectedRound);
    if (!winner) {
      card.hidden = true;
      emailKey = "";
      emailLoaded = null;
      return;
    }
    card.hidden = false;
    var sent = !!winner.notifiedAt;
    $("send-email").disabled = true;
    var key = winner.id + "|" + (winner.notifiedAt || "") + "|" + token();
    if (key === emailKey) {
      $("send-email").disabled = !emailLoaded || sent;
      return;
    }
    emailKey = key;
    emailLoaded = null;
    var seq = ++emailSeq;
    setEmailStatus("正在生成预览… / Loading the preview…", false);
    callNotify(winner, true).then(function (res) {
      if (seq !== emailSeq) return;
      if (!res.data || !res.data.ok) { var d = describe(res); setEmailStatus(d.text, d.bad); return; }
      showPreview(res.data);
      if (res.data.alreadySent) {
        setEmailStatus("这位得主的邮件已经发送过了（" + formatWhen(res.data.notifiedAt) + "）。 / The email was already sent.", false);
        $("send-email").disabled = true;
      } else {
        setEmailStatus("确认收件人和内容后，点下面的按钮发送。 / Check the recipient and content, then press the button to send.", false);
        $("send-email").disabled = false;
      }
    }).catch(function () {
      if (seq !== emailSeq) return;
      setEmailStatus("连不上服务器。 / Could not reach the server.", true);
    });
  }

  function render() {
    renderRounds();
    renderEligible();
    renderPending();
    renderEmailCard();
    renderPublished();
  }

  // ---------- 操作 ----------
  $("draw").addEventListener("click", function () {
    if (!state.loaded || winnerForRound(selectedRound)) return;
    var pool = R.eligibleEntries(state.entries, selectedRound, state.winners);
    if (!pool.length) return;
    pending = pool[Math.floor(Math.random() * pool.length)];
    render();
  });
  $("redraw").addEventListener("click", function () {
    pending = null;
    render();
  });

  // Confirm saves the winner row; publish sets published_at. Two server calls, one click.
  $("confirm").addEventListener("click", function () {
    if (!pending) return;
    var entry = pending;
    $("confirm").disabled = true;
    api("POST", "/raffle/admin/confirm", { entryId: entry.id, roundDate: selectedRound }).then(function (res) {
      if (!res.data || !res.data.ok) {
        var d = describe(res);
        setDbStatus(d.text, d.bad);
        $("confirm").disabled = false;
        if (res.data && (res.data.error === "round_has_winner" || res.data.error === "not_eligible")) { pending = null; return loadState(); }
        return;
      }
      pending = null;
      return api("POST", "/raffle/admin/publish", { roundDate: selectedRound }).then(function (pub) {
        if (!pub.data || !pub.data.ok) {
          var d2 = describe(pub);
          setDbStatus("得主已保存，但还没公布到墙上：" + d2.text + " / Winner saved, not yet on the wall: use “Publish to the wall”.", true);
        } else {
          setDbStatus("得主已保存并公布。 / Winner saved and published.", false);
        }
        return loadState().then(function () {
          if (pub.data && pub.data.ok) setDbStatus("得主已保存并公布。 / Winner saved and published.", false);
        });
      });
    }).catch(function () {
      setDbStatus("连不上服务器，没有保存。 / Could not reach the server. Nothing was saved.", true);
      $("confirm").disabled = false;
    });
  });
  $("publish").addEventListener("click", function () {
    $("publish").disabled = true;
    api("POST", "/raffle/admin/publish", { roundDate: selectedRound }).then(function (res) {
      $("publish").disabled = false;
      if (!res.data || !res.data.ok) { var d = describe(res); setDbStatus(d.text, d.bad); return; }
      return loadState().then(function () { setDbStatus("已公布到墙上。 / Published to the wall.", false); });
    }).catch(function () {
      $("publish").disabled = false;
      setDbStatus("连不上服务器。 / Could not reach the server.", true);
    });
  });
  $("unpublish").addEventListener("click", function () {
    if (!winnerForRound(selectedRound)) return;
    if (!window.confirm("撤销本轮得主？之后可以重新抽。 / Retract this round's winner? You can draw again.")) return;
    api("POST", "/raffle/admin/retract", { roundDate: selectedRound }).then(function (res) {
      if (!res.data || !res.data.ok) { var d = describe(res); setDbStatus(d.text, d.bad); return; }
      return loadState().then(function () { setDbStatus("已撤销本轮得主。 / Winner retracted.", false); });
    }).catch(function () { setDbStatus("连不上服务器。 / Could not reach the server.", true); });
  });
  $("clear-all").addEventListener("click", function () {
    api("POST", "/raffle/admin/reset").then(function () { return loadState(); });
  });

  $("notify-token").addEventListener("change", function () {
    try { if (!isLocalHost) sessionStorage.setItem(TOKEN_KEY, token()); } catch (err) {}
    loadState();
  });
  $("reload").addEventListener("click", function () { loadState(); });
  $("send-email").addEventListener("click", function () {
    var winner = winnerForRound(selectedRound);
    if (!winner || !emailLoaded) return;
    if (!window.confirm("发送给 " + emailLoaded.to + "？ / Send to " + emailLoaded.to + "?")) return;
    $("send-email").disabled = true;
    setEmailStatus("发送中… / Sending…", false);
    callNotify(winner, false).then(function (res) {
      var d = res.data || {};
      if (!d.ok) { var e = describe(res); setEmailStatus(e.text, e.bad); $("send-email").disabled = false; return; }
      if (d.status === "sent") {
        setEmailStatus("已发送给 " + d.to + "。 / Sent to " + d.to + ".", false);
        emailKey = "";
        return loadState();
      } else if (d.status === "already_sent") {
        setEmailStatus("这位得主的邮件已经发送过了，没有重复发送。 / Already sent. Nothing was sent again.", false);
        return loadState();
      } else {
        var why = d.reason === "local_preview" ? "本地预览" : (d.reason === "no_api_key" ? "服务器没有配置 RESEND_API_KEY" : "仅预览");
        setEmailStatus("演示模式（" + why + "）：没有真的发信，也没有记录发送时间。 / Dry run — nothing was sent and no send time was recorded.", false);
        $("send-email").disabled = false;
      }
    }).catch(function () {
      setEmailStatus("连不上服务器，没有发送。 / Could not reach the server. Nothing was sent.", true);
      $("send-email").disabled = false;
    });
  });

  // ---------- 启动 ----------
  if (isLocalHost) {
    $("preview-banner").hidden = false;
    $("notify-token").value = "local-preview-token";  // local preview server only
  } else {
    try { $("notify-token").value = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (err) {}
  }
  loadState();
})();
