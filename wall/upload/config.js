// muShenzhen 2026 观众上传页。和大屏共用公开 anon key（见 AGENTS.md），没有新密钥。
window.UPLOAD_CONFIG = {
  proxy: "https://mufriends.mushenzhen.xyz/proxy",
  anonKey: "sb_publishable_TeAH2DCcPXl2e-MVtwyPOQ_kIEQ79YB",
  defaultSlug: "mushenzhen-2026",
  eventName: "muShenzhen 2026",
  eventDate: "2026-11-29",
  events: [
    { slug: "mushenzhen-2026", name: "muShenzhen 2026", date: "2026-11-29" }
  ],
  version: "upload v2",
  // Flip to true only after Sunny runs sql/mushenzhen-2026-raffle.sql.
  // Until then, the live host must not send raffle_entries columns or rows.
  raffleWrite: false
};
