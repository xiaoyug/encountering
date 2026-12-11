# 部署说明 · Sunny

给要合并和部署的人。预览站不会写正式库。

## 改了什么 · What changed

相对 `xiaoyug/encountering` 的 `main`，行为变化主要在 `wall/`。`yu/` 不再做话题卡，只留一个指向正式上传页的链接，自己不上传。`sql/` 里的脚本要你在 Dashboard 里执行，合并本身不会改库。

主要文件：

- `wall/upload/` 照片上传页（同意弹窗、压缩、分享）
- `wall/app.js` `wall/index.html` 大屏滚动、弹窗、5 秒轮询
- `wall/worker.js` 原有 `/proxy/*` 不动；新增只读 `GET /events/now`；`/upload` 指向静态页
- `wall/schedule.mjs` 解析 sola 的活动列表，并决定要不要翻下一页
- `wall/schedule-sample.json` 2026-11-27 拉下来的公开日程快照，给 Pages 和本地预览用
- `wall/wrangler.toml` 没有改：还是 `mufriends-wall`，静态目录 `.`，域名 `mufriends.mushenzhen.xyz`
- `sql/mushenzhen-2026-rls.sql` 要执行
- `sql/mushenzhen-session-optional.sql` 可不执行
- `yu/` 旧上传页改成跳转说明

没有新的密钥。客户端仍是原来的公开 anon key。

## sola 日程 · Live calendar

来源是公开 JSON，不是网页 HTML，也没有 iCal：

`GET https://api.sola.day/api/v1/events?group_id=3mywjlvveoge2&limit=100&page=N`

不传 `collection`，所以上游页面里的 upcoming 和 past 都会进来，再按 `start <= now < end` 过滤。网站上的 `page=2` 只是每页 20 条的翻页；同一批活动在 `limit=100` 时往往在第一页就到齐。2026-11-27 实测：全量 51 条，`limit=100` 的 `total_pages` 是 1；`collection=upcoming&limit=20` 有 3 页。第 2 页上的活动（例如 ClawCon）已经在这 51 条里，标题和起止时间对得上。

Worker 仍会按 `meta.next_page` 翻页，最多 10 页，避免以后超过 100 条时丢掉后面的场。整份列表缓存 8 分钟（`max-age=480`）。任何一页失败都返回空列表（HTTP 502），墙上名字退回 `muShenzhen 2026`，上传不中断。

时间在 API 里是 UTC。下面是按 `Asia/Shanghai` 换算后的结果，和 sola 页面一致。

第 1 页（upcoming, limit 20）里的 5 场：

| 标题 Title | 开始–结束 Start–end (上海) |
|---|---|
| 开幕仪式 / Opening Ceremony | 2026-11-29 14:00–16:30 |
| Tech on, life on | 2026-11-30 14:00–17:00 |
| The Art of the Pasture · Hong Lok Club Farm Day Trip / 牧野之艺 · 康乐会农场一日游 | 2026-12-01 08:00–21:00 |
| 【额外付费 / Extra Fee】瓦楞纸板快速原型 \| Cardboard Prototyping | 2026-12-01 10:00–12:00 |
| PaXini · From Touch to Data: Workshop & Pitches / 帕西尼 · 从触觉到数据：工作坊与路演 | 2026-12-01 14:00–17:00 |

第 2 页里的 5 场：

| 标题 Title | 开始–结束 Start–end (上海) |
|---|---|
| ClawCon 大会 / ClawCon Conference | 2026-12-06 12:30–17:00 |
| 未来人实验室｜个人生物基线检测 / Future Human Lab \| Personal Biomarker Baseline | 2026-12-07 08:30–11:00 |
| 清晨养生功法 / Morning Body Practice | 2026-12-07 09:00–10:00 |
| 长寿与再生医学开幕日 / Longevity & Regenerative Medicine · 上午场 / Morning Session | 2026-12-07 10:00–12:00 |
| 未来人实验室｜量化自我工作坊 / Future Human Lab \| Quantified Self Workshop | 2026-12-07 14:00–16:30 |

这批标题里有中文、英文和长标题。2026-11-27 的公开列表里没有 emoji。预览可以用 `?now=2026-12-06T14:00:00%2B08:00`，黑块应显示 `ClawCon 大会 / ClawCon Conference`（第 2 页上的那场，当时只有它在进行）。

## 合并 · Review and merge

1. 看 `helinaio/encountering` 分支 `cursor/mushenzhen-2026-photo-wall-8277` 相对 `xiaoyug/encountering` `main` 的 diff。
2. 确认没有人要求把代码 push 到 `xiaoyug/yu` 或 `xiaoyug/mufriends-wall`。
3. 合并进 `xiaoyug/encountering` 的 `main`。GitHub Pages 如果跟的是这个仓库的预览分支，以你们自己的 Pages 设置为准；正式站不靠 Pages。

## 数据库 · SQL

在 Supabase SQL Editor 里执行 `sql/mushenzhen-2026-rls.sql`。这一份要跑。

`sql/mushenzhen-session-optional.sql` 只是给照片加 `session_id` / `session_title`。不跑也可以：上传遇到未知列会去掉这两项再试一次，照片仍然进 `mushenzhen-2026`。

## 部署 · Deploy

```bash
cd wall && npx wrangler deploy
```

只 push git 不会更新 `mufriends.mushenzhen.xyz`。`wrangler.toml` 的域名和 `/proxy` 上游没有改。

## 上线后检查 · Verify

- `https://mufriends.mushenzhen.xyz/upload/?e=mushenzhen-2026` 能打开，预览横幅不出现。
- `https://mufriends.mushenzhen.xyz/events/now` 返回 JSON，`source` 为 `sola`。失败时应是 502 且 `events: []`。
- `https://mufriends.mushenzhen.xyz/?e=mushenzhen-2026` 大屏大约每 5 秒拉一次新照片。空墙也会记住时间，第一张新照片下一轮能出现。
- 手机上传一张，不同意则没有新照片；同意后大约 10 秒内上墙。
- 大屏按 `M`，点 `✕`，照片从墙上消失。

## 回滚 · Rollback

1. 在 `xiaoyug/encountering` 的 `main` 上 `git revert` 这次合并提交并 push。
2. 再执行一次 `cd wall && npx wrangler deploy`，让线上 Worker 回到旧脚本。
3. 已经执行的 SQL 不会随 git revert 自动撤销。RLS 若要改回去，需要单独写 SQL。可选的 session 列留着也无害。

## 现场网络 · Venue test

用会场 Wi‑Fi 打开正式上传页，用微信内置浏览器和一台系统浏览器各传一张。微信若打不开 sola 或 supabase，先看是不是 Wi‑Fi 拦了外网。大屏电脑用有线或稳定 Wi‑Fi，浏览器全屏。

## 已知限制 · Limits

- 同意文案还没有律师定稿。
- 不要先印二维码。墙上二维码指向 `https://mufriends.mushenzhen.xyz/upload/`，部署成功后再印。
- `M` 没有密码。
- 手机若解不开 HEIC，页面会提示换 JPG 或 PNG。上传前会把图压成 JPEG，长边最多 1600。
- 分享菜单里 App 的顺序由系统决定。
- 免费 Supabase 大约闲置 7 天会暂停。暂停后再在 Dashboard 里 Resume。
- Pages 预览读的是 `schedule-sample.json`，不是线上 `/events/now`。

## 抽奖 · Raffle

额外的随机抽奖，不改现有优质投稿奖励流程。奖品是 muShenzhen 搪瓷杯，共 4 轮，开奖日为 2026 年 12 月 11、15、17、18 日（Asia/Shanghai）。

准备上线抽奖时，在 SQL Editor 执行 `sql/mushenzhen-2026-raffle.sql`。邮箱只存在 `raffle_entries`，匿名密钥不能读这张表。公开墙不要查询邮箱。得主表 `raffle_winners` 只保存姓名、轮次和 `published_at`，匿名只能读取已公布的行。

在该脚本执行之前，上传页的 `raffleWrite` 必须保持 `false`。这样正式域名不会向库写入新表或新列，现有照片上传不受影响。公开署名仍只写入已有的 `nickname`（社交账号或姓名，不含邮箱）。

开奖需要人工确认后再公布，不要做成自动上墙。抽奖同意文案还没有法务定稿。

### 得主邮件（Resend）· Winner email

得主确认后，工作人员在 `/raffle/` 点「发送得主邮件」，由 Worker 的 `POST /raffle/notify` 经 Resend 发出中英双语邮件。发件地址在 mushenzhen.xyz 下，不是 Helina 的个人邮箱。邮件文案见交付里的 `WINNER_EMAIL_COPY.md`。公布到墙上和发邮件是两个独立动作。

上线前按顺序做：

1. **Resend 加域名并验证 DNS。** 在 Resend 添加 `mushenzhen.xyz`（或它的子域），把它给出的 SPF、DKIM（以及 Resend 要求的其他记录）加到域名 DNS，等状态变成 Verified。DMARC 建议一起配。
2. **确认发件地址。** 代码里的默认值 `muShenzhen <raffle@mushenzhen.xyz>` 只是占位。用别的地址就设变量 `RAFFLE_FROM`（在 `wrangler.toml` 的 `[vars]` 或 Dashboard 里设，不是密钥）。地址必须在已验证的域名下。
3. **设密钥。** 在 `wall/` 目录下依次执行，值不要写进代码、聊天或 git：
   ```bash
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put RAFFLE_ADMIN_TOKEN
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   ```
   `RAFFLE_ADMIN_TOKEN` 是工作人员口令（自己生成一串长随机字符），只发给要发邮件的人。`SUPABASE_SERVICE_ROLE_KEY` 在 Supabase Dashboard → Project Settings → API，只能放在 Worker，绝不能出现在页面或 `config.js`。
4. **执行 SQL。** `sql/mushenzhen-2026-raffle.sql` 末尾新增 `raffle_winners.notified_at` 和 `notify_message_id` 两列（可重复执行）。
5. **部署。** `cd wall && npx wrangler deploy`。
6. **确认收件文案日期。** 领取截止日现在是占位 `2026-12-18`，在 `wall/raffle-email.mjs` 的 `COLLECT_BY` 里改，由 Helina 定。

接口行为：

- 必须带 `Authorization: Bearer <RAFFLE_ADMIN_TOKEN>`。没设口令时接口直接返回 503，不会放行。
- 浏览器只传 `entryId` 和 `roundDate`。姓名和邮箱由 Worker 用 service-role 密钥在服务端读 `raffle_winners` 和 `raffle_entries`，只有 `raffle_winners` 里已有这位得主才会发。邮箱不会出现在公开墙的任何请求里。
- 幂等：先把 `notified_at` 从空改成当前时间（只会有一个请求成功），再调用 Resend，并带 `Idempotency-Key`。已有 `notified_at` 就返回 `already_sent`，不再发。Resend 报错时会清掉 `notified_at`，可以重试。
- 没有 `RESEND_API_KEY` 时返回 dry run：只给出完整邮件预览，不发、不记录。请求里带 `"dryRun": true` 也一样。后台就是先用 dry run 显示收件人和预览。
- 本地预览（`node wall/server.js`）永远是 dry run，用假数据，口令默认 `local-preview-token`，只在本机。

得主现在由后台确认时写进 `raffle_winners`（见下一节），所以邮件接口找得到已确认的得主。上线后先用自己的邮箱做一条测试报名，抽中、确认、发一封，确认收到、再点一次不会重发。

### 抽奖后台和墙上得主 · Admin and wall winners

后台 `/raffle/` 读真实报名，抽签仍在浏览器里按原来的规则（同一邮箱每轮一条、已中奖的不再参加）。确认得主时写进 `raffle_winners`，公布时写 `published_at`。墙每 20 秒读一次已公布的得主，用同一个白框灯箱弹出照片和姓名，停 15 秒。

三个接口都在 Worker 里，用同一个 `RAFFLE_ADMIN_TOKEN`：

- `GET /raffle/admin/state?round=YYYY-MM-DD`：这一轮的报名和全部得主（含邮箱，只给持口令的人）。
- `POST /raffle/admin/confirm`：服务器按同样的规则再检查一遍，通过了才插入得主。每个活动每一轮只能有一位。
- `POST /raffle/admin/publish` 和 `POST /raffle/admin/retract`：公布，或撤销（已经发过邮件的得主不能撤销）。

所以除了上面「得主邮件」里的步骤，还要：

1. SQL 已包含：`raffle_winners.photo_url`、匿名只读 `id, name, photo_url, round_date, published_at`、service-role 对得主表的读写权限。仍是同一份 `sql/mushenzhen-2026-raffle.sql`，可重复执行。
2. 密钥同上：`SUPABASE_SERVICE_ROLE_KEY`、`RAFFLE_ADMIN_TOKEN`（以及发信用的 `RESEND_API_KEY`）。没配时后台会显示「数据库还没设置好」，不会报错或写库。
3. 部署后打开 `https://mufriends.mushenzhen.xyz/raffle/`，输入口令，应该能看到当前这一轮的真实报名。
4. 把 `wall/config.js` 里的 `raffleWinnersRead` 改成 `true` 再部署。默认是 `false`：在这之前线上墙完全不会请求得主表。即使改成 `true`，表不存在时墙也只是静默什么都不显示。
5. 测一遍：上传页用自己的邮箱报名一条（需要 `raffleWrite: true`）→ 后台抽签、确认 → 墙上约 20 秒内弹出得主 → 刷新墙不会再弹同一位（记在这台浏览器的 `localStorage`，键 `mushenzhen-2026-raffle-shown`，清掉就能重看）。
6. 墙上只读 `id, name, photo_url, round_date, published_at`，匿名密钥读不到邮箱、entry_id 或邮件状态。后台的邮箱只经过 Worker 的口令接口。

墙一次只弹一位：如果一块屏幕是刚打开的、有好几位已公布但没弹过的得主，只弹最新那位，其余记为已看过。

本机预览：`node wall/server.js` 自带一个内存里的假数据库，后台和得主弹窗都能完整演示（口令 `local-preview-token`，墙地址加 `&raffleSim=1`）。重启就清空。

