"use strict";

/* =========================================================
 *  設定
 * ========================================================= */
const DEFAULTS = {
  backend: "mock",
  endpoints: {
    mock: "(不要)",
    llamacpp: "http://localhost:8000/v1/chat/completions",
  },
  models: {
    mock: "mock-uniform-random-0.0B",
    llamacpp: "qwen2.5-0.5b-instruct-q8_0",
  },
  n: 1, temp: 1.5 /* スライダー上限。散乱を少しでも増やす */, decay: 0.75, watt: 65, yen: 31,
};

const store = {
  get() { try { return JSON.parse(localStorage.getItem("cloudChamber.v1") || "{}"); } catch { return {}; } },
  set(v) { try { localStorage.setItem("cloudChamber.v1", JSON.stringify(v)); } catch {} },
};

const $ = (id) => document.getElementById(id);
const ui = {
  backend: $("backend"), model: $("model"), endpoint: $("endpoint"), temp: $("temp"), decay: $("decay"),
  watt: $("watt"), yen: $("yen"), runBtn: $("runBtn"), resetBtn: $("resetBtn"), pingBtn: $("pingBtn"),
  nSeg: $("nSeg"), log: $("log"), chamber: $("chamber"),
};

const cfg = (() => {
  const saved = store.get();
  const c = {
    backend: saved.backend || DEFAULTS.backend,
    endpoints: { ...DEFAULTS.endpoints, ...(saved.endpoints || {}) },
    models: { ...DEFAULTS.models, ...(saved.models || {}) },
    n: saved.n || DEFAULTS.n,
    temp: saved.temp ?? DEFAULTS.temp,
    decay: saved.decay ?? DEFAULTS.decay,
    watt: saved.watt || DEFAULTS.watt,
    yen: saved.yen ?? DEFAULTS.yen,
  };
  // URL パラメータで上書き: ?mode=llamacpp&endpoint=...&model=...&n=3
  const q = new URLSearchParams(location.search);
  if (q.get("mode") && DEFAULTS.endpoints[q.get("mode")]) c.backend = q.get("mode");
  if (q.get("endpoint")) c.endpoints[c.backend] = q.get("endpoint");
  if (q.get("model")) c.models[c.backend] = q.get("model");
  if (q.get("n")) c.n = Math.min(3, Math.max(1, +q.get("n") || 1));
  return c;
})();

function saveCfg() { store.set(cfg); }

function syncUI() {
  ui.backend.value = cfg.backend;
  ui.model.value = cfg.models[cfg.backend];
  ui.endpoint.value = cfg.endpoints[cfg.backend];
  ui.endpoint.disabled = cfg.backend === "mock";
  ui.temp.value = cfg.temp; $("tempOut").textContent = (+cfg.temp).toFixed(2);
  ui.decay.value = cfg.decay; $("decayOut").textContent = (+cfg.decay).toFixed(2);
  ui.watt.value = cfg.watt; ui.yen.value = cfg.yen;
  [...ui.nSeg.children].forEach((b) => b.classList.toggle("on", +b.dataset.n === cfg.n));
  $("hudBackend").textContent = "ENGINE: " + { mock: "MOCK", llamacpp: "LLAMA.CPP" }[cfg.backend];
}

ui.backend.onchange = () => { cfg.backend = ui.backend.value; syncUI(); saveCfg(); };
ui.model.oninput = () => { cfg.models[cfg.backend] = ui.model.value.trim(); saveCfg(); };
ui.endpoint.oninput = () => { cfg.endpoints[cfg.backend] = ui.endpoint.value.trim(); saveCfg(); };
ui.temp.oninput = () => { cfg.temp = +ui.temp.value; syncUI(); saveCfg(); };
ui.decay.oninput = () => { cfg.decay = +ui.decay.value; syncUI(); saveCfg(); };
ui.watt.oninput = () => { cfg.watt = Math.max(1, +ui.watt.value || 1); saveCfg(); };
ui.yen.oninput = () => { cfg.yen = Math.max(0, +ui.yen.value || 0); saveCfg(); };
ui.nSeg.onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  cfg.n = +b.dataset.n; syncUI(); saveCfg();
  if (sim.running) ensureSlots();
};

/* =========================================================
 *  メトリクス
 * ========================================================= */
const M = { req: 0, tok: 0, inferMs: 0, px: 0, axisReq: 0, scat: 0, ovf: 0, lost: 0, frozenMs: 0, inflight: 0, lat: [] };
function resetMetrics() {
  Object.assign(M, { req: 0, tok: 0, inferMs: 0, px: 0, axisReq: 0, scat: 0, ovf: 0, lost: 0, frozenMs: 0, inflight: 0, lat: [] });
}

const fmtInt = (n) => Math.round(n).toLocaleString("en-US");
function fmtSci(n) {
  if (!isFinite(n) || n <= 0) return "—";
  const e = Math.floor(Math.log10(n)); const m = n / 10 ** e;
  const sup = String(e).split("").map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[d] ?? d).join("");
  return `約 ${m.toFixed(1)}×10${sup} 倍 遅い`;
}

function renderMetrics() {
  $("mReq").textContent = fmtInt(M.req);
  $("mTok").textContent = fmtInt(M.tok);
  $("mMsPx").innerHTML = (M.px > 0 ? (M.inferMs / M.px).toFixed(1) : "—") + "<small>ms/px</small>";
  const avg = M.req ? M.inferMs / M.req : 0;
  $("mLat").innerHTML = (M.req ? avg.toFixed(0) : "—") + "<small>ms</small>";
  $("mScat").innerHTML = (M.axisReq ? ((M.scat / M.axisReq) * 100).toFixed(1) : "—") + "<small>%</small>";
  $("mOvf").textContent = `${fmtInt(M.ovf)} / ${fmtInt(M.lost)}`;
  const wh = (cfg.watt * M.inferMs) / 3.6e6; // W × ms → Wh
  $("mWh").innerHTML = (wh < 1 ? wh.toFixed(4) : wh.toFixed(2)) + "<small>Wh</small>";
  const yen = (wh / 1000) * cfg.yen;
  $("mYen").textContent = "¥" + (yen < 0.01 ? yen.toFixed(5) : yen.toFixed(3));
  $("mRatio").textContent = M.req ? fmtSci(avg / 1e-5) : "—";
  $("inflight").textContent = "IN-FLIGHT " + M.inflight;
  $("hudFrozen").textContent = `t_phys stopped ${(M.frozenMs / 1000).toFixed(3)} s`;
  $("hudParticles").textContent = "PARTICLES: " + sim.particles.filter((p) => p.alive).length;
  drawSpark();
}

const spark = $("spark"), sctx = spark.getContext("2d");
function drawSpark() {
  const w = spark.width, h = spark.height, arr = M.lat;
  sctx.clearRect(0, 0, w, h);
  if (!arr.length) { $("sparkMax").textContent = ""; return; }
  const max = Math.max(200, ...arr.map((d) => d.ms));
  $("sparkMax").textContent = `max ${max.toFixed(0)}ms`;
  const bw = w / 120;
  arr.forEach((d, i) => {
    const bh = Math.max(2, (d.ms / max) * (h - 4));
    sctx.fillStyle = d.role === "X" ? "#6fd3ff" : "#c79bff";
    sctx.globalAlpha = d.bad ? 1 : 0.55;
    sctx.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
  });
  sctx.globalAlpha = 1;
}

/* =========================================================
 *  ログ
 * ========================================================= */
const LOG_MAX = 400;
let logQueue = [];
function log(html) { logQueue.push(html); }
function flushLog() {
  if (!logQueue.length) return;
  const el = ui.log;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  const frag = document.createDocumentFragment();
  for (const h of logQueue) { const d = document.createElement("div"); d.innerHTML = h; frag.appendChild(d); }
  logQueue = [];
  el.appendChild(frag);
  while (el.childElementCount > LOG_MAX) el.firstElementChild.remove();
  if (nearBottom) el.scrollTop = el.scrollHeight;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sys = (msg, cls = "") => log(`<span class="tag-S">[SYS]</span> <span class="${cls}">${msg}</span>`);

/* =========================================================
 *  推論レイヤー（ここが無駄遣いの本体）
 * ========================================================= */
const GRAMMAR_INT = 'root ::= [0-9] | [1-9] [0-9] | [1-9] [0-9] [0-9]'; // 0〜999（255超えはオーバーフローとして扱う）

/**
 * 座標推論のプロンプトを作る。
 * 小型モデルは「範囲0〜255」のような説明文中の数字をコピーしがちなので、式だけを英語で渡す
 * （実測で Qwen2.5 0.5B の正解率が最も高かった形。経緯は blog/how-it-works.md）。
 * @param {number} pos 現在の座標
 * @param {number} v 速度（負なら減算として表記）
 * @returns {string} プロンプト文字列
 */
const promptAxis = (pos, v) =>
  `What is ${pos} ${v < 0 ? "-" : "+"} ${Math.abs(v)}? Answer with the number only.`;

const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); }, { once: true });
});
const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** モック脳：計算はできるが、たまにそれっぽく間違える */
function mockBrain(req) {
  const { pos, v } = req.ctx;
  const correct = pos + v;
  const pErr = 0.04 + cfg.temp * 0.12;
  if (Math.random() > pErr) return String(correct < 0 ? correct + 256 : correct);
  const s = String(Math.abs(correct));
  const glitches = [
    () => correct + rint(-9, 9) || correct + 1,                          // 繰り上がりミス的な誤差
    () => pos - v,                                                          // 符号の取り違え
    () => +s.split("").reverse().join(""),                                  // 桁の反転
    () => +`${pos}${Math.abs(v)}`,                                          // 文字列連結（JS仕草）
    () => Math.abs(v) * 10 + rint(0, 9),                                    // 速度をそのまま座標と勘違い
    () => pos,                                                              // 何も起きなかったことにする
    () => Math.abs(correct),                                                // 負数を鏡像反射
    () => +String(pos).replace(/\d$/, String(rint(0, 9))),                  // 1の位だけ適当
  ];
  let out = glitches[rint(0, glitches.length - 1)]();
  if (!isFinite(out) || out < 0) out = Math.abs(out) || 0;
  return String(Math.min(999, Math.round(out)));
}

/** 1回の推論リクエスト。戻り値 { text, ms, tokens } */
async function infer(req, signal) {
  const t0 = performance.now();
  M.inflight++;
  try {
    if (cfg.backend === "mock") {
      // 対数正規っぽい遅延 + たまに謎のスパイク（GCとかサーマルスロットリングとか）
      let ms = 210 * Math.exp(gauss() * 0.42);
      if (Math.random() < 0.03) ms += rnd(600, 1600);
      await sleep(ms, signal);
      const text = mockBrain(req);
      const tokens = Math.ceil(req.prompt.length * 0.85) + text.length + 1;
      return { text, ms: performance.now() - t0, tokens };
    }

    const endpoint = cfg.endpoints[cfg.backend];
    const model = cfg.models[cfg.backend];
    // llama-cpp-python（OpenAI 互換 API + GBNF grammar）
    const body = {
      model, messages: [{ role: "user", content: req.prompt }],
      max_tokens: 4,
      temperature: cfg.temp, grammar: GRAMMAR_INT,
    };
    const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
    const j = await r.json();
    const text = j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text ?? "";
    return { text, tokens: j.usage?.total_tokens ?? 0, ms: performance.now() - t0 };
  } finally {
    M.inflight--;
  }
}

function account(role, res, bad) {
  M.req++; M.tok += res.tokens; M.inferMs += res.ms;
  M.lat.push({ role, ms: res.ms, bad }); if (M.lat.length > 120) M.lat.shift();
}

/* =========================================================
 *  霧箱（256×256 の uint8 空間）
 * ========================================================= */
const N = 256;
const cv = $("cv"), ctx = cv.getContext("2d");
const img = ctx.createImageData(N, N);
let buf = new Float32Array(N * N);      // 飛跡（凝結した霧）の濃度
let tmp = new Float32Array(N * N);
const bgNoise = new Float32Array(N * N); // 過飽和アルコール蒸気のムラ
for (let i = 0; i < N * N; i++) bgNoise[i] = Math.random();

const sim = { gen: 0, running: false, abort: null, particles: [], slots: 0, nextId: 1, fails: 0, frame: 0 };

function deposit(x, y, a) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  const i = y * N + x; buf[i] = Math.min(1.8, buf[i] + a);
}
function stamp(x, y, type, k) {
  if (type === "alpha") {
    deposit(x, y, 0.95 * k);
    deposit(x + 1, y, 0.5 * k); deposit(x - 1, y, 0.5 * k); deposit(x, y + 1, 0.5 * k); deposit(x, y - 1, 0.5 * k);
    deposit(x + 1, y + 1, 0.2 * k); deposit(x - 1, y - 1, 0.2 * k); deposit(x + 1, y - 1, 0.2 * k); deposit(x - 1, y + 1, 0.2 * k);
  } else {
    if (Math.random() < 0.72) deposit(x + rnd(-0.4, 0.4), y + rnd(-0.4, 0.4), 0.75 * k); // β線は数珠状に途切れる
  }
}
function trail(x0, y0, x1, y1, type, k) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
  for (let i = 0; i <= steps; i++) { const t = i / steps; stamp(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, type, k); }
}
function burst(x, y, n, a) { for (let i = 0; i < n; i++) deposit(x + gauss() * 2, y + gauss() * 2, a * Math.random()); }

const wrapDelta = (d) => ((d + 128) % 256 + 256) % 256 - 128;
const mod256 = (v) => ((v % 256) + 256) % 256;

function renderChamber(now) {
  const decay = 0.965 + cfg.decay * 0.031; // 0.965〜0.996
  // 蒸気の拡散（飛跡がふわっと膨らんで消える）
  if (sim.frame % 3 === 0) {
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      tmp[i] = buf[i] * 0.92 + (buf[i - 1] + buf[i + 1] + buf[i - N] + buf[i + N]) * 0.02;
    }
    const t = buf; buf = tmp; tmp = t;
  }
  // ランダムな霧粒（背景放射・宇宙線ノイズ）
  for (let k = 0; k < 6; k++) deposit(rint(0, 255), rint(0, 255), rnd(0.05, 0.18));
  if (Math.random() < 0.004) { // たまに宇宙線ミュー粒子が横切る（これは Math.random() 製）
    const a = rnd(0, Math.PI), cx = rnd(40, 216), cy = rnd(40, 216);
    trail(cx - Math.cos(a) * 300, cy - Math.sin(a) * 300, cx + Math.cos(a) * 300, cy + Math.sin(a) * 300, "beta", 0.6);
  }

  const d = img.data, shimmer = now * 0.0004;
  for (let i = 0, p = 0; i < N * N; i++, p += 4) {
    let v = (buf[i] *= decay);
    if (v < 0.002) { buf[i] = 0; v = 0; }
    const b = bgNoise[i];
    const fog = 4 + b * 5 + Math.sin(shimmer + b * 6.283) * 1.5;
    let r = fog * 0.6, g = fog * 0.85, bl = fog * 1.25;
    if (v > 0) {
      const f = v > 0.03 ? 0.82 + Math.random() * 0.36 : 1; // チラチラ
      const L = Math.min(1.25, v * f);
      r += L * 205; g += L * 222; bl += L * 240;
    }
    d[p] = r; d[p + 1] = g; d[p + 2] = bl; d[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // 線源：ウラン原石（ウランガラスっぽい緑の燐光）
  const pulse = 0.75 + Math.sin(now * 0.0021) * 0.12 + Math.random() * 0.06;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const g1 = ctx.createRadialGradient(128, 128, 0, 128, 128, 22);
  g1.addColorStop(0, `rgba(157,255,138,${0.55 * pulse})`);
  g1.addColorStop(0.35, `rgba(89,224,194,${0.22 * pulse})`);
  g1.addColorStop(1, "rgba(40,120,140,0)");
  ctx.fillStyle = g1; ctx.beginPath(); ctx.arc(128, 128, 22, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.fillStyle = `rgba(70,110,70,${0.9})`;
  ctx.beginPath();
  [[-4, -2], [-1, -5], [3, -4], [5, 0], [3, 4], [-2, 5], [-5, 2]].forEach(([dx, dy], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, 128 + dx, 128 + dy));
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = `rgba(190,255,170,${0.65 * pulse})`;
  ctx.fillRect(126, 126, 2, 2); ctx.fillRect(129, 129, 1, 1);

  // 粒子の先端：推論待ちの間は赤熱・膨張
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const p of sim.particles) {
    if (!p.alive) continue;
    if (p.pending) {
      const el = now - p.pendingStart;
      const r = 1.2 + Math.min(el / 80, 8);
      const heat = Math.min(1, el / 900);
      const gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      gr.addColorStop(0, `rgba(255,${240 - heat * 150},${200 - heat * 180},0.95)`);
      gr.addColorStop(0.4, `rgba(255,${120 - heat * 70},40,${0.55})`);
      gr.addColorStop(1, "rgba(255,40,10,0)");
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(Math.round(p.x) - (p.type === "alpha" ? 1 : 0), Math.round(p.y) - (p.type === "alpha" ? 1 : 0), p.type === "alpha" ? 2 : 1, p.type === "alpha" ? 2 : 1);
    }
  }
  ctx.restore();
}

/* =========================================================
 *  粒子のライフサイクル
 * ========================================================= */
async function askAxis(p, axis, pos, v, signal) {
  const role = axis;
  const res = await infer({ role, prompt: promptAxis(pos, v), ctx: { pos, v } }, signal);
  const m = String(res.text).match(/-?\d+/);
  const ideal = mod256(pos + v);
  const tag = `<span class="tag-${role}">[${role}-LLM#${p.id}]</span>`;
  const ms = `<span class="ms">(${res.ms.toFixed(0)}ms)</span>`;
  M.axisReq++;
  if (!m) {
    M.lost++; account(role, res, true);
    log(`${tag} ${pos} -> ??? ${ms} <span class="err">✖観測不能 "${esc(String(res.text).slice(0, 16))}"</span>`);
    return { value: pos, ms: res.ms };
  }
  const raw = parseInt(m[0], 10);
  const value = mod256(raw);
  let note = "";
  const bad = value !== ideal;
  if (raw > 255 || raw < 0) { M.ovf++; note += ` <span class="ovf">↻overflow ${raw}→${value}</span>`; }
  if (bad) { M.scat++; note += ` <span class="scat">⚛散乱 (期待値 ${ideal}, Δ${wrapDelta(value - ideal) >= 0 ? "+" : ""}${wrapDelta(value - ideal)})</span>`; }
  account(role, res, bad);
  log(`${tag} ${pos} -> ${value} ${ms}${note}`);
  return { value, ms: res.ms };
}

/**
 * 線源から粒子を1つ放出する。
 * 粒子種別は LLM だと常に片方へ偏る（実測で 20/20 alpha など）ため、ここだけは Math.random() に任せる。
 * @returns {object} 放出した粒子
 */
function emit() {
  const type = Math.random() < 0.45 ? "alpha" : "beta";
  const p = {
    id: sim.nextId++, type, x: 128 + rnd(-3, 3), y: 128 + rnd(-3, 3),
    vx: 0, vy: 0, age: 0, life: 0, curl: 0, stall: 0, alive: true, pending: false, pendingStart: 0,
  };
  sim.particles.push(p);
  log(`<span class="tag-T">[EMIT#${p.id}]</span> ${type} <span class="ms">(Math.random)</span>`);

  const ang = rnd(0, Math.PI * 2);
  const sp = type === "alpha" ? rnd(5, 8) : rnd(3, 5.5);
  p.vx = Math.cos(ang) * sp; p.vy = Math.sin(ang) * sp;
  p.life = type === "alpha" ? rint(4, 7) : rint(24, 48);
  p.curl = type === "beta" ? (Math.random() < 0.5 ? -1 : 1) * rnd(0.05, 0.2) : 0;
  burst(p.x, p.y, type === "alpha" ? 10 : 4, 0.4);
  return p;
}

async function stepParticle(p, signal) {
  // β線は磁場で曲がり、熱揺らぎも受ける（プロンプトに渡す速度にだけ反映）
  if (p.type === "beta") {
    const c = Math.cos(p.curl), s = Math.sin(p.curl);
    [p.vx, p.vy] = [p.vx * c - p.vy * s + gauss() * 0.35, p.vx * s + p.vy * c + gauss() * 0.35];
  }
  const x0 = Math.round(p.x), y0 = Math.round(p.y);
  const vx = Math.round(p.vx), vy = Math.round(p.vy);

  p.pending = true; p.pendingStart = performance.now();
  // X担当とY担当は互いの座標を知らないまま、独立に推論する
  const [rx, ry] = await Promise.all([askAxis(p, "X", x0, vx, signal), askAxis(p, "Y", y0, vy, signal)]);
  p.pending = false;
  M.frozenMs += Math.max(rx.ms, ry.ms);

  const x1 = rx.value, y1 = ry.value;
  const dx = wrapDelta(x1 - x0), dy = wrapDelta(y1 - y0);
  const dist = Math.hypot(dx, dy);
  M.px += dist;
  p.age++;

  const k = p.type === "alpha" ? 0.75 + 0.7 * (p.age / p.life) : 0.85; // α線は終端ほど濃い（Bragg peak）
  const wrapped = Math.abs(x1 - x0) > 128 || Math.abs(y1 - y0) > 128;
  if (wrapped || dist > 48) {
    // ワープ／オーバーフロー：飛跡は繋がらず、両端に霧が湧く
    burst(x0, y0, 6, 0.5); burst(x1, y1, 10, 0.6);
  } else {
    trail(x0, y0, x1, y1, p.type, k);
  }
  p.x = x1; p.y = y1;

  // 観測された移動量から速度を更新（LLMの計算ミスが運動量に乗る）
  p.vx = Math.max(-12, Math.min(12, dx * 0.6 + vx * 0.4));
  p.vy = Math.max(-12, Math.min(12, dy * 0.6 + vy * 0.4));
  p.stall = dist < 0.5 ? p.stall + 1 : 0;

  if (p.age >= p.life || p.stall >= 3) {
    p.alive = false;
    if (p.type === "alpha") burst(p.x, p.y, 14, 0.7);
    sys(`粒子#${p.id} (${p.type}) 停止 — ${p.age} steps / ${p.age * 2} requests`);
  }
}

async function slotLoop(slotIndex, signal, gen) {
  while (sim.running && !signal.aborted && slotIndex < cfg.n) {
    try {
      const p = emit();
      while (sim.running && p.alive) await stepParticle(p, signal);
      sim.fails = 0;
      await sleep(rnd(60, 260), signal);
    } catch (e) {
      if (e.name === "AbortError") break;
      sim.fails++;
      sim.particles.forEach((p) => { if (p.pending) p.alive = false; });
      sys(`推論失敗: ${esc(e.message || e)}`, "err");
      setStatus("err", "ERROR");
      if (sim.fails >= 3) {
        sys("3回連続で失敗したので停止します。サーバー起動・エンドポイント・CORS を確認してください。", "err");
        stop(); break;
      }
      await sleep(1000, signal).catch(() => {});
    }
  }
  if (gen === sim.gen) sim.slots--;
}

function ensureSlots() {
  while (sim.running && sim.slots < cfg.n) { const i = sim.slots++; slotLoop(i, sim.abort.signal, sim.gen); }
}

function setStatus(kind, text) { $("statusDot").className = "dot " + kind; $("statusText").textContent = text; }

function start() {
  sim.running = true; sim.abort = new AbortController(); sim.fails = 0; sim.gen++; sim.slots = 0;
  ui.runBtn.textContent = "■ 停止"; ui.runBtn.classList.add("running");
  $("rec").classList.add("on"); setStatus("busy", "INFERRING");
  sys(`観測開始 — engine=${cfg.backend} model=${esc(cfg.models[cfg.backend])} particles=${cfg.n}`);
  ensureSlots();
}
function stop() {
  sim.running = false; sim.abort?.abort();
  sim.particles.forEach((p) => { p.pending = false; p.alive = false; });
  ui.runBtn.textContent = "▶ 開始"; ui.runBtn.classList.remove("running");
  $("rec").classList.remove("on");
  if ($("statusText").textContent !== "ERROR") setStatus("", "STANDBY");
}
ui.runBtn.onclick = () => (sim.running ? stop() : start());
ui.resetBtn.onclick = () => { resetMetrics(); buf.fill(0); ui.log.innerHTML = ""; sim.particles = sim.particles.filter((p) => p.alive); renderMetrics(); };

ui.pingBtn.onclick = async () => {
  sys(`接続テスト: ${esc(cfg.endpoints[cfg.backend])}`);
  try {
    const res = await infer({ role: "X", prompt: promptAxis(128, 6), ctx: { pos: 128, v: 6 } });
    sys(`応答 "${esc(res.text)}" (${res.ms.toFixed(0)}ms, ${res.tokens} tokens) — 期待値 134`, "");
    setStatus("ok", "READY");
  } catch (e) {
    sys(`接続失敗: ${esc(e.message || e)}`, "err"); setStatus("err", "ERROR");
  }
};

/* =========================================================
 *  メインループ
 * ========================================================= */
let lastMetrics = 0;
function frame(now) {
  sim.frame++;
  renderChamber(now);
  if (now - lastMetrics > 120) {
    lastMetrics = now;
    sim.particles = sim.particles.filter((p) => p.alive || p.pending);
    renderMetrics(); flushLog();
    if (sim.running && $("statusText").textContent !== "ERROR") setStatus(M.inflight ? "busy" : "ok", M.inflight ? "INFERRING" : "RUNNING");
  }
  requestAnimationFrame(frame);
}

syncUI();
renderMetrics();
sys(`待機中。エンジン: ${cfg.backend}。▶ 開始 で観測を始めます。`);
requestAnimationFrame(frame);
