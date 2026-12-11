/* muShenzhen 2026 raffle winner email: copy + renderer.
 * Pure functions, no I/O. Used by the Worker (worker.js), the local preview
 * server (server.js) and the tests. Plain text and simple inline-styled HTML,
 * no remote images, so it renders the same in any mail client.
 */

export var EVENT = "mushenzhen-2026";
export var DRAW_DATES = ["2026-12-11", "2026-12-15", "2026-12-17", "2026-12-18"];

// TO CONFIRM (Sunny): the real sender address once the domain is verified in Resend.
export var DEFAULT_FROM = "muShenzhen <raffle@mushenzhen.xyz>";

// TO CONFIRM (Helina): last day to collect the enamel mug at the front desk.
export var COLLECT_BY = { iso: "2026-12-18", zh: "2026 年 12 月 18 日", en: "18 Dec 2026" };

export var VENUE = "OCT-LOFT C2";
export var EVENT_DATES = { zh: "2026 年 11 月 29 日至 12 月 18 日", en: "29 Nov – 18 Dec 2026" };

export var SUBJECT = "[Photo Wall Raffle] You won a muShenzhen mug";

var BRAND = { lime: "#DFFF2F", ink: "#212121", cream: "#FAFAED" };

export function cleanName(value) {
  var name = String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return name.slice(0, 80);
}

export function roundLabels(roundDate) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(roundDate || ""));
  if (!m) return null;
  var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var month = parseInt(m[2], 10);
  var day = parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return {
    zh: m[1] + " 年 " + month + " 月 " + day + " 日",
    en: day + " " + months[month - 1] + " " + m[1]
  };
}

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function copyFor(name, roundDate) {
  var r = roundLabels(roundDate);
  if (!r) throw new Error("bad roundDate");
  var who = cleanName(name) || "friend";
  return {
    who: who,
    zh: {
      title: "恭喜 " + who + "！",
      lead: "你在 muShenzhen 2026 照片上传抽奖的 " + r.zh + " 开奖中，赢得了 muShenzhen 搪瓷杯。",
      howTo: "领取方式",
      steps: [
        "地点：" + VENUE + " 前台（活动时间：" + EVENT_DATES.zh + "）",
        "请出示这封邮件，或报上你的姓名",
        "请在 " + COLLECT_BY.zh + " 前领取"
      ],
      thanks: "谢谢你分享来自 mushenzhen 的瞬间。",
      sign: "— mushenzhen 团队"
    },
    en: {
      title: "Congratulations, " + who + "!",
      lead: "You won the muShenzhen enamel mug in the " + r.en + " draw of the muShenzhen 2026 photo-upload raffle.",
      howTo: "How to collect",
      steps: [
        "Where: the front desk at " + VENUE + " (the event runs " + EVENT_DATES.en + ")",
        "Bring this email, or just tell us your name",
        "Please collect by " + COLLECT_BY.en
      ],
      thanks: "Thanks for sharing your mushenzhen moments.",
      sign: "— the mushenzhen team"
    }
  };
}

function textBlock(c, colon) {
  return [c.title, "", c.lead, "", c.howTo + colon]
    .concat(c.steps.map(function (s) { return "- " + s; }))
    .concat(["", c.thanks, c.sign]).join("\n");
}

function htmlBlock(c, lang) {
  var steps = c.steps.map(function (s) {
    return '<li style="margin:0 0 6px 0;">' + esc(s) + "</li>";
  }).join("");
  return '<div lang="' + lang + '" style="padding:24px 28px;">' +
    '<h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;color:' + BRAND.ink + ';">' + esc(c.title) + "</h1>" +
    '<p style="margin:0 0 16px 0;font-size:16px;line-height:1.55;">' + esc(c.lead) + "</p>" +
    '<p style="margin:0 0 6px 0;font-size:14px;font-weight:700;letter-spacing:0.04em;">' + esc(c.howTo) + "</p>" +
    '<ul style="margin:0 0 16px 0;padding-left:20px;font-size:16px;line-height:1.55;">' + steps + "</ul>" +
    '<p style="margin:0 0 4px 0;font-size:16px;line-height:1.55;">' + esc(c.thanks) + "</p>" +
    '<p style="margin:0;font-size:16px;line-height:1.55;">' + esc(c.sign) + "</p>" +
    "</div>";
}

export function renderWinnerEmail(opts) {
  var c = copyFor(opts.name, opts.roundDate);
  var text = textBlock(c.zh, "：") + "\n\n----------\n\n" + textBlock(c.en, ":") + "\n";
  var html = '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>" + esc(SUBJECT) + "</title></head>" +
    '<body style="margin:0;padding:0;background:' + BRAND.cream + ';color:' + BRAND.ink + ';' +
    'font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'PingFang SC\',\'Microsoft YaHei\',Arial,sans-serif;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + BRAND.cream + ';"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:2px solid ' + BRAND.ink + ';">' +
    '<tr><td style="background:' + BRAND.lime + ';padding:14px 28px;border-bottom:2px solid ' + BRAND.ink + ';">' +
    '<span style="font-size:20px;font-weight:700;letter-spacing:0.02em;color:' + BRAND.ink + ';">muShenzhen 2026</span>' +
    '<span style="font-size:13px;letter-spacing:0.14em;color:' + BRAND.ink + ';">&nbsp;&nbsp;A — CITY — FOR — MAKERS</span></td></tr>' +
    "<tr><td>" + htmlBlock(c.zh, "zh-CN") +
    '<div style="border-top:2px solid ' + BRAND.ink + ';"></div>' +
    htmlBlock(c.en, "en") + "</td></tr></table></td></tr></table></body></html>";
  return { subject: SUBJECT, text: text, html: html };
}
