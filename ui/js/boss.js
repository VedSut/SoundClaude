// Joke in-app boss fight triggered by "Династия" — VILLIAN.
// Strictly inside the app window: never touches Windows, shortcuts, or processes.
// Shift+Esc always exits immediately.

import { art } from "./api.js";

const BOSS_IMG = "assets/boss.png";
const MAX_HP = 1000;
const PLAYER_HP = 3;

export function isDynasty(t) {
  if (!t) return false;
  const title = (t.title || "").toLowerCase();
  const who = `${t.user?.username || ""} ${title}`.toLowerCase();
  return (title.includes("династия") || title.includes("dynasty")) && (who.includes("villian") || who.includes("villain"));
}

let active = null;
export const isBossOpen = () => !!active;

function loadImage(src) {
  return new Promise((ok) => {
    if (!src) return ok(null);
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

function drawFallbackBoss(ctx, x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#1a1a1a";
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#FF5500"; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = "#E6E8EB";
  ctx.fillRect(-r * 0.55, -r * 0.22, r * 0.42, r * 0.2);
  ctx.fillRect(r * 0.13, -r * 0.22, r * 0.42, r * 0.2);
  ctx.fillStyle = "#FF5500";
  ctx.fillRect(-r * 0.28, r * 0.28, r * 0.56, r * 0.12);
  ctx.restore();
}

export function openBoss(track, onWin) {
  if (active) return;

  const root = document.createElement("div");
  root.className = "boss-lock";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Мини-игра: босс-файт");
  root.innerHTML = `
    <div class="boss-head">
      <div class="boss-warn">ОКНО ЗАБЛОКИРОВАНО &middot; ШУТКА</div>
      <div class="boss-title">ПОБЕДИ БОССА, ЧТОБЫ ВЕРНУТЬСЯ В SOUNDCLAUDE</div>
      <div class="boss-sub">WASD / стрелки / мышь — движение &middot; Пробел / ЛКМ — огонь &middot; Shift+Esc — выход</div>
    </div>
    <div class="boss-bars">
      <div class="boss-hp"><i class="boss-hp-fill"></i><span class="boss-hp-txt">VILLIAN &mdash; ${MAX_HP}/${MAX_HP}</span></div>
      <div class="boss-lives" aria-label="Жизни"></div>
    </div>
    <canvas class="boss-canvas"></canvas>
    <div class="boss-msg" hidden>
      <div class="boss-msg-title"></div>
      <div class="boss-msg-sub"></div>
      <div class="boss-msg-actions">
        <button type="button" class="btn btn-signal" data-b="retry">Повторить</button>
        <button type="button" class="btn btn-ghost" data-b="exit">Выйти</button>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const canvas = root.querySelector(".boss-canvas");
  const ctx = canvas.getContext("2d");
  const hpFill = root.querySelector(".boss-hp-fill");
  const hpTxt = root.querySelector(".boss-hp-txt");
  const livesEl = root.querySelector(".boss-lives");
  const msg = root.querySelector(".boss-msg");
  const msgTitle = root.querySelector(".boss-msg-title");
  const msgSub = root.querySelector(".boss-msg-sub");

  let W = 900, H = 560, raf = 0, last = performance.now(), dead = false;
  let portrait = null;
  Promise.resolve()
    .then(() => loadImage(BOSS_IMG))
    .then((img) => img || loadImage(art(track, "t500x500")))
    .then((img) => { portrait = img; });

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(320, r.width);
    H = Math.max(260, r.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const keys = new Set();
  const pointer = { down: false, x: null, y: null };
  let st = null;

  const reset = () => {
    msg.hidden = true;
    st = {
      over: false,
      t: 0,
      shake: 0,
      player: { x: W / 2, y: H - 72, r: 8, hp: PLAYER_HP, inv: 0, cd: 0 },
      boss: { x: W / 2, y: 118, r: 58, hp: MAX_HP, hit: 0, atk: 0.7, dash: 0, dir: 1 },
      eb: [], // enemy bullets
      pb: [], // player bullets
      sp: [], // hit sparks
    };
    syncHud();
  };

  const syncHud = () => {
    const hp = Math.max(0, Math.ceil(st.boss.hp));
    const phase = hp > 660 ? 1 : hp > 330 ? 2 : 3;
    hpFill.style.transform = `scaleX(${hp / MAX_HP})`;
    hpTxt.textContent = `VILLIAN · ФАЗА ${phase} — ${hp}/${MAX_HP}`;
    livesEl.innerHTML = Array.from({ length: PLAYER_HP }, (_, i) => `<i class="${i < st.player.hp ? "on" : ""}"></i>`).join("");
  };

  const close = (won) => {
    if (dead) return;
    dead = true;
    cancelAnimationFrame(raf);
    removeEventListener("resize", resize);
    removeEventListener("keydown", onKey, true);
    removeEventListener("keyup", onKeyUp);
    removeEventListener("pointerup", onPointerUp);
    root.remove();
    active = null;
    if (won && onWin) onWin();
  };

  const finish = (won) => {
    st.over = true;
    if (won) return close(true);
    msgTitle.textContent = "ПОРАЖЕНИЕ";
    msgSub.textContent = `У босса осталось ${Math.ceil(st.boss.hp)} HP. Попробуешь ещё?`;
    msg.hidden = false;
  };

  const onKey = (e) => {
    if (e.key === "Escape" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); close(false); return; }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    keys.add(e.code);
  };
  const onKeyUp = (e) => keys.delete(e.code);

  const setPointer = (e) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
  };
  canvas.addEventListener("pointerdown", (e) => { pointer.down = true; setPointer(e); });
  canvas.addEventListener("pointermove", (e) => { if (pointer.down) setPointer(e); });
  const onPointerUp = () => { pointer.down = false; };
  addEventListener("pointerup", onPointerUp);

  root.querySelector('[data-b="retry"]').addEventListener("click", reset);
  root.querySelector('[data-b="exit"]').addEventListener("click", () => close(false));

  addEventListener("resize", resize);
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKeyUp);

  const shootEnemy = (x, y, vx, vy, r = 6, col = "#E6E8EB") => st.eb.push({ x, y, vx, vy, r, col });
  const sparks = (x, y, n, col) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 60 + Math.random() * 180;
      st.sp.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.25 + Math.random() * 0.2, col });
    }
  };

  const attack = (phase) => {
    const { boss, player } = st;
    const base = Math.atan2(player.y - boss.y, player.x - boss.x);
    if (phase === 1) {
      for (let i = -3; i <= 3; i++) {
        const a = base + i * 0.19;
        shootEnemy(boss.x, boss.y + 20, Math.cos(a) * 260, Math.sin(a) * 260, 6, i === 0 ? "#FF5500" : "#E6E8EB");
      }
      st.boss.atk = 0.72;
      if (Math.random() < 0.35) {
        const n = 12, off = st.t * 1.4;
        for (let i = 0; i < n; i++) {
          const a = off + (Math.PI * 2 * i) / n;
          shootEnemy(boss.x, boss.y, Math.cos(a) * 190, Math.sin(a) * 190, 5, "#E6E8EB");
        }
      }
    } else if (phase === 2) {
      const n = 16, off = st.t * 2.3;
      for (let i = 0; i < n; i++) {
        const a = off + (Math.PI * 2 * i) / n;
        shootEnemy(boss.x, boss.y, Math.cos(a) * 235, Math.sin(a) * 235, 6, i % 2 ? "#FF5500" : "#E6E8EB");
      }
      for (let i = -2; i <= 2; i++) {
        const a = base + i * 0.14;
        shootEnemy(boss.x, boss.y + 18, Math.cos(a) * 320, Math.sin(a) * 320, 7, "#FF5500");
      }
      st.boss.atk = 0.54;
    } else {
      const n = 22, off = st.t * 3.1;
      for (let i = 0; i < n; i++) {
        const a = off + (Math.PI * 2 * i) / n;
        shootEnemy(boss.x, boss.y, Math.cos(a) * 265, Math.sin(a) * 265, 6, i % 3 ? "#E6E8EB" : "#FF5500");
      }
      for (let i = -1; i <= 1; i++) {
        const a = base + i * 0.11;
        shootEnemy(boss.x, boss.y + 14, Math.cos(a) * 390, Math.sin(a) * 390, 7, "#FF5500");
      }
      st.boss.atk = 0.42;
    }
  };

  const step = (dt) => {
    st.t += dt;
    st.shake = Math.max(0, st.shake - dt * 18);
    if (st.over) return;

    const p = st.player, b = st.boss;
    const phase = b.hp > 660 ? 1 : b.hp > 330 ? 2 : 3;

    // Player movement
    let dx = 0, dy = 0;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) dx -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) dx += 1;
    if (keys.has("KeyW") || keys.has("ArrowUp")) dy -= 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) dy += 1;
    if (dx || dy) {
      const len = Math.hypot(dx, dy);
      p.x += (dx / len) * 340 * dt;
      p.y += (dy / len) * 340 * dt;
      pointer.x = pointer.y = null;
    } else if (pointer.down && pointer.x != null) {
      p.x += (pointer.x - p.x) * Math.min(1, dt * 14);
      p.y += (pointer.y - p.y) * Math.min(1, dt * 14);
    }
    p.x = Math.max(20, Math.min(W - 20, p.x));
    p.y = Math.max(180, Math.min(H - 22, p.y));
    p.inv = Math.max(0, p.inv - dt);

    // Player firing
    p.cd -= dt;
    if ((keys.has("Space") || pointer.down) && p.cd <= 0) {
      p.cd = 0.11;
      st.pb.push({ x: p.x - 6, y: p.y - 12, vy: -640 });
      st.pb.push({ x: p.x + 6, y: p.y - 12, vy: -640 });
    }

    // Boss movement
    const speed = phase === 1 ? 150 : phase === 2 ? 235 : 310;
    b.x += b.dir * speed * dt;
    if (b.x < 90 || b.x > W - 90) { b.dir *= -1; b.x = Math.max(90, Math.min(W - 90, b.x)); }
    b.y = 112 + Math.sin(st.t * (phase + 1.2)) * (phase === 3 ? 28 : 16);
    b.hit = Math.max(0, b.hit - dt * 6);
    b.atk -= dt;
    if (b.atk <= 0) attack(phase);

    // Update bullets
    for (let i = st.pb.length - 1; i >= 0; i--) {
      const s = st.pb[i];
      s.y += s.vy * dt;
      if (s.y < -20) { st.pb.splice(i, 1); continue; }
      if (Math.hypot(s.x - b.x, s.y - b.y) < b.r + 4) {
        st.pb.splice(i, 1);
        b.hp -= 10;
        b.hit = 1;
        sparks(s.x, s.y, 4, "#FF5500");
        syncHud();
        if (b.hp <= 0) { finish(true); return; }
      }
    }
    for (let i = st.eb.length - 1; i >= 0; i--) {
      const s = st.eb[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.x < -30 || s.x > W + 30 || s.y < -30 || s.y > H + 30) { st.eb.splice(i, 1); continue; }
      if (p.inv <= 0 && Math.hypot(s.x - p.x, s.y - p.y) < s.r + p.r - 2) {
        st.eb.splice(i, 1);
        p.hp -= 1;
        p.inv = 1.4;
        st.shake = 10;
        sparks(p.x, p.y, 16, "#FF5500");
        syncHud();
        if (p.hp <= 0) { finish(false); return; }
      }
    }
    for (let i = st.sp.length - 1; i >= 0; i--) {
      const s = st.sp[i];
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (s.life <= 0) st.sp.splice(i, 1);
    }
  };

  const draw = () => {
    ctx.save();
    ctx.fillStyle = "#111214";
    ctx.fillRect(0, 0, W, H);
    if (st.shake > 0) ctx.translate((Math.random() - 0.5) * st.shake, (Math.random() - 0.5) * st.shake);

    // Arena grid
    ctx.strokeStyle = "rgba(230,232,235,0.06)";
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    // Boss portrait
    const b = st.boss;
    ctx.save();
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.clip();
    if (portrait) {
      const s = Math.max((b.r * 2) / portrait.width, (b.r * 2) / portrait.height);
      ctx.drawImage(portrait, b.x - (portrait.width * s) / 2, b.y - (portrait.height * s) / 2, portrait.width * s, portrait.height * s);
    } else drawFallbackBoss(ctx, b.x, b.y, b.r);
    if (b.hit > 0) { ctx.fillStyle = `rgba(255,85,0,${b.hit * 0.45})`; ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2); }
    ctx.restore();
    ctx.strokeStyle = b.hit > 0 ? "#FF5500" : "#E6E8EB";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.stroke();

    // Player bullets
    ctx.fillStyle = "#FF5500";
    for (const s of st.pb) ctx.fillRect(s.x - 2, s.y - 8, 4, 14);

    // Enemy bullets
    for (const s of st.eb) {
      ctx.fillStyle = s.col;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
    }

    // Player
    const p = st.player;
    if (!(p.inv > 0 && Math.floor(st.t * 16) % 2 === 0)) {
      ctx.fillStyle = "#E6E8EB";
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 16);
      ctx.lineTo(p.x + 13, p.y + 12);
      ctx.lineTo(p.x, p.y + 6);
      ctx.lineTo(p.x - 13, p.y + 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#FF5500";
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
    }

    // Sparks
    for (const s of st.sp) {
      ctx.globalAlpha = Math.max(0, s.life * 2.5);
      ctx.fillStyle = s.col;
      ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    draw();
    if (!dead) raf = requestAnimationFrame(loop);
  };

  active = { close };
  reset();
  raf = requestAnimationFrame(loop);
}
