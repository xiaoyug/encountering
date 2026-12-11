-- muShenzhen 2026 · 抽奖（马克杯）表结构
-- Sunny 在 Supabase Dashboard → SQL Editor 整段执行。不会随代码部署自动执行。
-- 在 sql/mushenzhen-2026-rls.sql 之后跑。执行前若项目暂停，先 Resume。
--
-- 抽奖是额外的随机奖，不替代现有优质投稿奖励。
-- 奖品：muShenzhen 搪瓷杯。开奖日（Asia/Shanghai）：2026-12-11、12-15、12-17、12-18（共 4 轮）。
-- 每一轮覆盖「上一轮开奖日当天结束之后」到「本轮开奖日当天结束」之间的有效报名。
-- 第一轮从活动开始日 2026-11-29 00:00+08 起，到 2026-12-11 23:59:59.999+08 止。
-- 「当天结束」按 Asia/Shanghai 日历日的最后一毫秒。同一邮箱每轮只算一次（最早一条），
-- 已公布的得主不再进入后面轮次。开奖后需人工确认，再写入 raffle_winners.published_at。
--
-- 邮箱只存在 raffle_entries，不进 photos，也不进 raffle_winners。
-- 匿名密钥不能读取 raffle_entries。公开墙不要 select 邮箱，也不要 select * from raffle_entries。
-- 墙上得主横幅只读 raffle_winners 里已公布的 name。
--
-- 未执行本脚本前，上传页 raffleWrite 必须保持 false，以免向正式库写入未知表或列。

begin;

create table if not exists public.raffle_entries (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid references public.photos(id),
  event text not null default 'mushenzhen-2026',
  name text not null,
  email text not null,
  social_handle text not null default '',
  opted_in boolean not null default true,
  consent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists raffle_entries_event_created_idx
  on public.raffle_entries (event, created_at);

create index if not exists raffle_entries_event_email_idx
  on public.raffle_entries (event, lower(email));

create table if not exists public.raffle_winners (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid references public.raffle_entries(id),
  event text not null default 'mushenzhen-2026',
  name text not null,
  round_date date not null,
  published_at timestamptz,
  photo_url text,
  created_at timestamptz not null default now()
);

-- 同一活动同一轮只公布一位得主
create unique index if not exists raffle_winners_event_round_unique
  on public.raffle_winners (event, round_date);

alter table public.raffle_entries enable row level security;
alter table public.raffle_winners enable row level security;

-- 邮箱表：匿名只能插入自己的报名，不能读、改、删。
revoke all on table public.raffle_entries from anon, authenticated;
grant insert (photo_id, event, name, email, social_handle, opted_in, consent_at)
  on table public.raffle_entries to anon;

drop policy if exists "raffle entries anon insert" on public.raffle_entries;
create policy "raffle entries anon insert" on public.raffle_entries
  for insert to anon
  with check (
    opted_in = true
    and event = 'mushenzhen-2026'
    and char_length(btrim(name)) between 1 and 80
    and char_length(btrim(email)) between 3 and 120
    and position('@' in email) > 1
    and char_length(coalesce(social_handle, '')) <= 80
  );

-- 得主表：匿名只能读取已公布的行（姓名、照片、轮次、公布时间），不能写入。
-- 墙上轮询读的就是这个 select：id, name, photo_url, round_date, published_at。
-- entry_id、notified_at、notify_message_id 不在匿名可读列里；邮箱只在 raffle_entries。
-- photo_url 只是已经公开的上墙照片地址。可重复执行：旧库先补列再授权。
alter table public.raffle_winners add column if not exists photo_url text;

revoke all on table public.raffle_winners from anon, authenticated;
grant select (id, event, name, round_date, published_at, photo_url) on table public.raffle_winners to anon;

drop policy if exists "raffle winners anon read published" on public.raffle_winners;
create policy "raffle winners anon read published" on public.raffle_winners
  for select to anon
  using (published_at is not null and event = 'mushenzhen-2026');

-- 得主邮件（Resend）：由 Worker 的 POST /raffle/notify 用 service-role 密钥读写。
-- 新增两列，可重复执行。匿名只有上面列出的 select 列权限，读不到这两列。
-- notified_at 不为空 = 邮件已发过，接口不会再发（防重复）。
alter table public.raffle_winners add column if not exists notified_at timestamptz;
alter table public.raffle_winners add column if not exists notify_message_id text;

-- 后台（Worker 的 /raffle/admin/*）也用 service-role 密钥：读报名、确认得主时插入一行、
-- 公布时写 published_at、撤销时删除（已发过邮件的不会被删）。
-- service_role 在 Supabase 里默认有权限；这里写明，方便核对。邮箱仍然只有服务端读得到。
grant select on table public.raffle_entries to service_role;
grant select, insert, update, delete on table public.raffle_winners to service_role;

commit;

notify pgrst, 'reload schema';
