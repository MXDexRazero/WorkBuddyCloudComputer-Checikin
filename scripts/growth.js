#!/usr/bin/env node
/**
 * WorkBuddy 成长计划自动化：派猫猫旅行 / 开启盲盒 / 连登奖励兑换 / 抽奖
 *
 * 复用 decrypt-token.js 读取本机登录态（支持明文与 $wbEncrypted 字段加密），
 * 所有操作按服务端状态幂等执行：
 *   - 旅行 arrived -> claim；idle 且未达每日上限 -> 读取 config 选地点 depart；traveling -> 跳过
 *   - 盲盒（能量开 Buddy 盲盒）：猫猫在家（idle）且能量足够（affordable > 0）-> 按 max_open_count 开启
 *   - 连登档位 available -> redeem（默认兑换所有已解锁档位）；locked/claimed -> 跳过
 *   - 抽奖 chances > 0 且模块已开启 -> draw，直到次数用完
 *
 * 读接口走 codebuddy.cn，写接口走 www.codebuddy.cn（可用环境变量覆盖）。
 */
"use strict";

const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const READ_HOST = process.env.WORKBUDDY_GROWTH_DOMAIN || "www.codebuddy.cn";
const WRITE_HOST = process.env.WORKBUDDY_GROWTH_WRITE_DOMAIN || "www.codebuddy.cn";

function log(msg) {
  console.log(`[${new Date().toLocaleString("zh-CN", { hour12: false })}] ${msg}`);
}

function readAuth() {
  const decryptPath = path.join(__dirname, "decrypt-token.js");
  let out;
  try {
    out = execFileSync(process.execPath, [decryptPath], {
      encoding: "utf8",
      timeout: 20000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (e) {
    throw new Error("读取登录令牌失败（请确认 WorkBuddy 桌面端已登录）");
  }
  const lines = out.split(/\r?\n/);
  let token = "";
  const meta = { uid: "", domain: "", eid: "" };
  for (const line of lines) {
    if (line.startsWith("DECRYPT_RESULT:")) {
      const v = line.slice("DECRYPT_RESULT:".length);
      if (v.startsWith("ERR")) throw new Error("令牌解密失败：" + v);
      token = v.trim();
    } else if (line.startsWith("ACCOUNT_UID:")) meta.uid = line.slice("ACCOUNT_UID:".length).trim();
    else if (line.startsWith("AUTH_DOMAIN:")) meta.domain = line.slice("AUTH_DOMAIN:".length).trim();
    else if (line.startsWith("ENTERPRISE_ID:")) meta.eid = line.slice("ENTERPRISE_ID:".length).trim();
  }
  if (!token) throw new Error("未获取到 accessToken");
  return { token, ...meta };
}

function makeCaller(auth) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: "Bearer " + auth.token,
    "X-User-Id": auth.uid,
    "User-Agent": "WorkBuddy-DailyCheckin/1.1",
  };
  return async function call(host, method, p, payload) {
    const res = await fetch(`https://${host}${p}`, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(payload || {}),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text || "{}"); } catch { data = { raw: text.slice(0, 300) }; }
    const ok = res.status >= 200 && res.status < 300 && (data.code === undefined || data.code === 0 || data.code === "0");
    return { ok, status: res.status, data };
  };
}

function shortErr(r) {
  const d = r && r.data ? r.data : {};
  return `HTTP ${r && r.status ? r.status : "?"} code=${d.code !== undefined ? d.code : "?"} msg=${d.msg || d.error || d.raw || ""}`;
}

function asInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

async function handleTravel(call) {
  const r = await call(READ_HOST, "GET", "/activity/growth/buddy/travel/status");
  if (!r.ok) { log("🐱 旅行状态查询失败：" + shortErr(r)); return { state: "unknown", data: {}, ok: false }; }
  const d = r.data.data || {};
  let state = d.state || "unknown";
  const loc = d.location || {};
  log(`🐱 猫猫旅行状态：${state}${loc.name ? "（" + loc.name + "）" : ""}`);

  if (state === "arrived") {
    const payload = d.record_id ? { record_id: d.record_id } : {};
    const claim = await call(WRITE_HOST, "POST", "/activity/growth/buddy/travel/claim", payload);
    if (claim.ok) {
      const cd = claim.data.data || {};
      const reward = asInt(cd.reward_credit) ?? asInt(d.reward_credit) ?? 0;
      log(`🐱 已领取旅行奖励：+${reward} 积分`);
      state = "idle";
    } else {
      log("🐱 领取旅行奖励失败：" + shortErr(claim));
      return { state: "arrived", data: d, ok: false };
    }
  }
  return { state, data: d, ok: true };
}

async function departTravel(call, travel) {
  if (!travel) return;
  if (travel.state === "traveling") {
    const d = travel.data || {};
    const left = d.arrive_at && d.server_now ? Math.max(0, d.arrive_at - d.server_now) : null;
    if (left !== null) {
      const minutes = Math.max(1, Math.round(left / 60));
      const eta = minutes < 60 ? `约 ${minutes} 分钟后返回` : `约 ${(left / 3600).toFixed(1)} 小时后返回`;
      log(`🐱 猫猫正在旅行中（${eta}），跳过派遣`);
    } else {
      log("🐱 猫猫正在旅行中，跳过派遣");
    }
    return;
  }
  if (travel.state !== "idle") return;
  if (travel.data && travel.data.daily_limit_reached) {
    log("🐱 今日猫猫出行次数已用完");
    return;
  }
  let locations = [];
  const cfg = await call(READ_HOST, "GET", "/activity/growth/buddy/travel/config");
  if (cfg.ok) locations = (cfg.data.data || cfg.data).locations || [];
  if (!locations.length) {
    log("🐱 未获取到可派遣地点，跳过派猫猫出行");
    return;
  }
  const locId = locations[0].id;
  const depart = await call(WRITE_HOST, "POST", "/activity/growth/buddy/travel/depart", { location_id: locId });
  if (depart.ok) {
    const dd = depart.data.data || {};
    const dl = dd.location || locations[0] || {};
    const name = dl.name || locId;
    log(`🐱 已派猫猫前往「${name}」`);
  } else {
    log("🐱 派出旅行失败：" + shortErr(depart));
  }
}

function buddyLabel(item) {
  const tpl = (item && item.template) || {};
  const inst = (item && item.instance) || {};
  const name = tpl.name || inst.name || "神秘 Buddy";
  const rarity = tpl.rarity || inst.rarity || "";
  return rarity ? `${name}（${rarity}）` : name;
}

async function handleBlindBox(call, travel) {
  // 盲盒仅在猫猫在家（idle）时开启
  if (!travel || travel.state !== "idle") {
    log(`🧧 Buddy 盲盒跳过：猫猫不在家（当前状态：${travel && travel.state ? travel.state : "unknown"}）`);
    return;
  }
  const q = await call(READ_HOST, "GET", "/activity/growth/buddy/quota");
  if (!q.ok) { log("🧧 Buddy 盲盒额度查询失败：" + shortErr(q)); return; }
  let d = q.data.data || {};
  let affordable = asInt(d.affordable) || 0;
  let balance = asInt(d.balance);
  const cost = asInt(d.cost_per_open) || 10;
  const maxOpen = Math.max(1, asInt(d.max_open_count) || 1);
  if (affordable <= 0) {
    log(`🧧 Buddy 盲盒：能量不足（余额 ${balance !== null ? balance : "?"}，每次消耗 ${cost}）`);
    return;
  }

  let total = 0;
  for (let round = 0; round < 5 && affordable > 0; round++) {
    const count = Math.min(affordable, maxOpen);
    const open = await call(WRITE_HOST, "POST", "/activity/growth/buddy/open", {
      count,
      client_token: crypto.randomUUID(),
    });
    if (!open.ok) { log("🧧 开启 Buddy 盲盒失败：" + shortErr(open)); break; }
    const od = open.data.data || {};
    const results = Array.isArray(od.results) ? od.results : [];
    if (results.length) {
      log(`🧧 开启 Buddy 盲盒 ×${count}，获得：${results.map(buddyLabel).join("、")}`);
    } else {
      const b = od.buddy;
      const name = b && typeof b === "object" ? (b.name || "新 Buddy") : (b || od.name || "新 Buddy");
      log(`🧧 开启 Buddy 盲盒 ×${count}，获得：${name}`);
    }
    total += results.length || count;

    const next = await call(READ_HOST, "GET", "/activity/growth/buddy/quota");
    if (!next.ok) break;
    d = next.data.data || {};
    affordable = asInt(d.affordable) || 0;
    const nb = asInt(d.balance);
    if (nb !== null) balance = nb;
  }
  if (total > 0) {
    log(`🧧 Buddy 盲盒完成：本次共开启 ${total} 个，剩余能量 ${balance !== null ? balance : "?"}`);
  }
}

const TIER_STATUS_KEYS = { "7d": "starter_status", "14d": "advanced_status", "28d": "legendary_status" };

async function handleStreak(call) {
  const r = await call(READ_HOST, "GET", "/activity/growth/redeem/summary");
  if (!r.ok) { log("📅 连登兑换状态查询失败：" + shortErr(r)); return; }
  const d = r.data.data || {};
  for (const tier of ["7d", "14d", "28d"]) {
    const status = d[TIER_STATUS_KEYS[tier]];
    if (status !== "available") {
      if (status && status !== "claimed" && status !== "locked") log(`📅 连登 ${tier} 状态：${status}`);
      continue;
    }
    const rr = await call(WRITE_HOST, "POST", "/activity/growth/redeem", {
      tier,
      client_token: crypto.randomUUID(),
    });
    if (rr.ok) {
      const rd = rr.data.data || {};
      const bits = [];
      const labels = { credit_granted: "积分", energy_granted: "能量", cards_granted: "补登卡", chances_granted: "抽奖机会" };
      for (const [k, label] of Object.entries(labels)) {
        const v = asInt(rd[k]);
        if (v) bits.push(`+${v} ${label}`);
      }
      log(`📅 ${tier} 连登奖励兑换成功（${bits.join("、") || "奖励已到账"}）`);
    } else {
      log(`📅 ${tier} 连登奖励兑换失败：${shortErr(rr)}`);
    }
  }
}

async function handleLottery(call) {
  let r = await call(READ_HOST, "GET", "/activity/growth/lottery/summary");
  if (!r.ok) { log("🎁 抽奖状态查询失败：" + shortErr(r)); return; }
  let d = r.data.data || {};
  let chances = asInt(d.chances) || 0;
  const enabled = !!(d.module && d.module.enabled);
  if (!enabled) { log("🎁 抽奖模块当前未开启"); return; }
  if (chances <= 0) { log("🎁 暂无抽奖机会"); return; }
  log(`🎁 当前有 ${chances} 次抽奖机会`);
  for (let i = 0; i < 20 && chances > 0; i++) {
    const draw = await call(WRITE_HOST, "POST", "/activity/growth/lottery/draw", {
      client_token: crypto.randomUUID(),
    });
    if (!draw.ok) { log("🎁 抽奖失败：" + shortErr(draw)); break; }
    const dd = draw.data.data || {};
    let prize = dd.prize_name || dd.prize || "未知奖品";
    if (typeof prize !== "string") prize = JSON.stringify(prize);
    if (dd.need_address || dd.require_address) prize += "（实物奖，请到成长中心填写收件信息）";
    log(`🎁 抽奖成功：${prize}`);
    const next = await call(READ_HOST, "GET", "/activity/growth/lottery/summary");
    if (next.ok) {
      d = next.data.data || {};
      chances = asInt(d.chances) || 0;
      if (!(d.module && d.module.enabled)) break;
    } else {
      chances = Math.max(0, chances - 1);
    }
  }
}

(async () => {
  try {
    const auth = readAuth();
    const call = makeCaller(auth);
    const travel = await handleTravel(call);
    await handleBlindBox(call, travel);
    await departTravel(call, travel);
    await handleStreak(call);
    await handleLottery(call);
  } catch (e) {
    log("❌ 成长计划任务失败：" + (e && e.message ? e.message : String(e)));
    process.exitCode = 1;
  }
})();
