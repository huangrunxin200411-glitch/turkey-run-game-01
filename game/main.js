// Gobble Run — Escape the Farm.
//
// A lane runner. You are a turkey on Thanksgiving morning. The farmer is
// behind you, the oven and the carving knife are ahead of you, and the
// forest is 1500 metres away. Reach it and you are free.
//
// Controls: Up / Down (or W / S) switch lane, Space jump, P pause,
// M mute, Enter or click to start / restart. The game runs in a desktop
// browser from static files, no network, no library.

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const overlay = document.getElementById("overlay");

const W = 960, H = 540;
const GROUND_Y = 452;            // top of the ground strip
const LANES = [372, 428, 484];   // lane centre y (feet)
const PLAYER_X = 180;
const GOAL_M = 1500;             // escape distance in metres
const START_LIVES = 3;

// ---- audio (Web Audio, no files) -----------------------------------------
let audioCtx = null;
let muted = false;
function beep(freq, dur, type = "sine", vol = 0.12, when = 0) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime + when;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch { /* audio is a bonus, never a blocker */ }
}
const sfx = {
  gobble() { beep(520, 0.09, "square", 0.06); beep(660, 0.09, "square", 0.06, 0.09); beep(780, 0.12, "square", 0.06, 0.18); },
  pickup() { beep(880, 0.08, "sine", 0.1); beep(1320, 0.1, "sine", 0.08, 0.07); },
  feather() { beep(660, 0.1, "sine", 0.1); beep(880, 0.1, "sine", 0.1, 0.09); beep(1320, 0.16, "sine", 0.1, 0.18); },
  hit() { beep(160, 0.22, "sawtooth", 0.16); beep(90, 0.3, "sawtooth", 0.14, 0.1); },
  jump() { beep(300, 0.12, "sine", 0.07); beep(520, 0.12, "sine", 0.06, 0.06); },
  win() { [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.22, "triangle", 0.12, i * 0.14)); },
  lose() { [392, 330, 262, 196].forEach((f, i) => beep(f, 0.25, "triangle", 0.1, i * 0.16)); },
};

// ---- helpers ---------------------------------------------------------------
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---- state -----------------------------------------------------------------
let state = "title";   // title | playing | paused | caught | escaped
let score = 0, distance = 0, lives = START_LIVES;
let speed = 260;       // px per second, grows with distance
let farmerGap = 0;     // 0..1, how close the farmer is (1 = caught)
let time = 0;
let spawnT = 0;
let shake = 0;
let lane = 1;          // 0 top, 1 middle, 2 bottom
let jumpV = 0, jumpY = 0, jumping = false;
let obstacles = [];
let pickups = [];
let clouds = [];
let trees = [];
let groundOff = 0;

function reset() {
  score = 0; distance = 0; lives = START_LIVES;
  speed = 260; farmerGap = 0; time = 0; spawnT = 0.8;
  shake = 0; lane = 1; jumpV = 0; jumpY = 0; jumping = false;
  obstacles = []; pickups = [];
  clouds = Array.from({ length: 5 }, () => ({ x: rand(0, W), y: rand(30, 150), s: rand(0.6, 1.3), v: rand(8, 20) }));
  trees = Array.from({ length: 6 }, (_, i) => ({ x: i * 180 + rand(0, 80), s: rand(0.8, 1.2) }));
  groundOff = 0;
}

// ---- spawning --------------------------------------------------------------
const OBSTACLES = [
  { kind: "fence",  w: 46, h: 52, low: true,  label: "fence" },
  { kind: "hay",    w: 56, h: 44, low: true,  label: "hay bale" },
  { kind: "knife",  w: 34, h: 96, low: false, label: "carving knife" },
  { kind: "oven",   w: 74, h: 104, low: false, label: "oven" },
];

function spawn() {
  const r = Math.random();
  // Keep it fair: never block all three lanes at once.
  const freeLane = Math.floor(rand(0, 3));
  const n = r < 0.45 ? 1 : 2;
  const used = new Set([freeLane]);
  for (let i = 0; i < n; i++) {
    let l = Math.floor(rand(0, 3));
    if (used.has(l)) continue;
    used.add(l);
    const t = OBSTACLES[Math.floor(rand(0, OBSTACLES.length))];
    obstacles.push({ ...t, x: W + 40 + i * 90, lane: l, hit: false });
  }
  // Corn trail in the free lane, sometimes a feather or a pumpkin.
  const trail = 3 + Math.floor(rand(0, 3));
  for (let i = 0; i < trail; i++) {
    pickups.push({ kind: "corn", x: W + 120 + i * 46, lane: freeLane });
  }
  if (Math.random() < 0.14) {
    pickups.push({ kind: "feather", x: W + 320, lane: Math.floor(rand(0, 3)) });
  }
  if (Math.random() < 0.05 && lives < START_LIVES) {
    pickups.push({ kind: "pumpkin", x: W + 380, lane: Math.floor(rand(0, 3)) });
  }
}

// ---- update ----------------------------------------------------------------
function update(dt) {
  time += dt;
  speed = 260 + Math.min(260, distance * 0.14);
  distance += (speed * dt) / 9;   // ~9 px per metre
  score += Math.floor(speed * dt * 0.06);
  groundOff = (groundOff + speed * dt) % 48;

  // Farmer: drifts closer over time, further on a hit, further back on pickups.
  farmerGap = clamp(farmerGap + dt * 0.012, 0, 1);
  if (farmerGap >= 1) return endGame("caught");

  // Jump physics.
  if (jumping) {
    jumpY += jumpV * dt;
    jumpV -= 1500 * dt;
    if (jumpY <= 0) { jumpY = 0; jumping = false; }
  }

  // Spawn.
  spawnT -= dt;
  if (spawnT <= 0) { spawn(); spawnT = rand(0.85, 1.5) * (340 / speed); }

  // Move world.
  const px = PLAYER_X, py = LANES[lane] - jumpY;
  for (const o of obstacles) o.x -= speed * dt;
  for (const p of pickups) p.x -= speed * dt;
  for (const c of clouds) { c.x -= c.v * dt; if (c.x < -90) { c.x = W + 40; c.y = rand(30, 150); } }
  for (const t of trees) { t.x -= speed * dt * 0.35; if (t.x < -70) t.x = W + rand(20, 120); }
  obstacles = obstacles.filter((o) => o.x > -120);
  pickups = pickups.filter((p) => p.x > -60);

  // Collisions.
  for (const o of obstacles) {
    if (o.hit) continue;
    const inLane = o.lane === lane;
    const overlapX = Math.abs(o.x - px) < (o.w / 2 + 26);
    const onGround = jumpY < 26;
    if (inLane && overlapX && (o.low ? onGround : true)) {
      o.hit = true;
      lives -= 1;
      farmerGap = clamp(farmerGap + 0.22, 0, 1);
      shake = 10;
      sfx.hit();
      if (lives <= 0) return endGame("caught");
    }
  }
  for (const p of pickups) {
    const inLane = p.lane === lane;
    const overlapX = Math.abs(p.x - px) < 34;
    const nearY = Math.abs(LANES[p.lane] - py) < 46;
    if (inLane && overlapX && nearY) {
      p.taken = true;
      if (p.kind === "corn") { score += 10; farmerGap = clamp(farmerGap - 0.01, 0, 1); sfx.pickup(); }
      if (p.kind === "feather") { score += 50; farmerGap = clamp(farmerGap - 0.05, 0, 1); sfx.feather(); }
      if (p.kind === "pumpkin") { lives = Math.min(START_LIVES, lives + 1); sfx.feather(); }
    }
  }
  pickups = pickups.filter((p) => !p.taken);
  if (shake > 0) shake = Math.max(0, shake - dt * 30);

  if (distance >= GOAL_M) return endGame("escaped");
}

function endGame(how) {
  state = how;
  if (how === "escaped") sfx.win(); else sfx.lose();
  showOverlay();
}

// ---- input -----------------------------------------------------------------
function doJump() {
  if (state !== "playing") return;
  if (!jumping) { jumping = true; jumpV = 560; sfx.jump(); }
}
function moveLane(d) {
  if (state !== "playing") return;
  lane = clamp(lane + d, 0, 2);
}
window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") { e.preventDefault(); moveLane(-1); }
  if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") { e.preventDefault(); moveLane(1); }
  if (e.key === " ") { e.preventDefault(); doJump(); }
  if (e.key === "p" || e.key === "P") togglePause();
  if (e.key === "m" || e.key === "M") { muted = !muted; }
  if (e.key === "Enter") startOrRestart();
});
canvas.addEventListener("click", () => {
  if (state !== "playing") startOrRestart();
});
overlay.addEventListener("click", (e) => {
  if (e.target.tagName === "BUTTON") startOrRestart();
});

function togglePause() {
  if (state === "playing") { state = "paused"; showOverlay(); }
  else if (state === "paused") { state = "playing"; showOverlay(); }
}
function startOrRestart() {
  reset();
  state = "playing";
  showOverlay();
  sfx.gobble();
}

// ---- overlay ---------------------------------------------------------------
function showOverlay() {
  const m = Math.floor(distance);
  if (state === "title") {
    overlay.className = "overlay";
    overlay.innerHTML = `
      <h1>🦃 Gobble Run</h1>
      <p class="big">Escape the farm — before you're dinner.</p>
      <p>Thanksgiving morning. The farmer is behind you, the oven and the
      carving knife are ahead. Dodge them, grab the corn, and run
      <b>${GOAL_M} metres</b> to the forest.</p>
      <p class="sub">↑ ↓ switch lane &nbsp;·&nbsp; Space jump &nbsp;·&nbsp; P pause &nbsp;·&nbsp; M mute</p>
      <button type="button">▶ Start running</button>`;
  } else if (state === "paused") {
    overlay.className = "overlay";
    overlay.innerHTML = `<h2>Paused</h2><p>Score ${score} · ${m} m</p><button type="button">Resume</button>`;
  } else if (state === "caught") {
    overlay.className = "overlay";
    overlay.innerHTML = `
      <h2>🍗 Caught!</h2>
      <p class="big">The farmer got you at ${m} m.</p>
      <p>Score ${score} · best distance ${m} m of ${GOAL_M} m.</p>
      <button type="button">↻ Run again</button>`;
  } else if (state === "escaped") {
    overlay.className = "overlay";
    overlay.innerHTML = `
      <h2>🌲 Escaped!</h2>
      <p class="big">You made it ${GOAL_M} m to the forest — no dinner today.</p>
      <p>Score ${score} · lives left ${lives}.</p>
      <button type="button">↻ Run again</button>`;
  } else {
    overlay.className = "overlay hidden";
  }
}

// ---- drawing ---------------------------------------------------------------
function drawTurkey(x, y, t) {
  const bob = Math.sin(t * 14) * 3;
  const legSwing = Math.sin(t * 14) * 6;
  ctx.save();
  ctx.translate(x, y + bob);
  // legs
  ctx.strokeStyle = "#e8912d"; ctx.lineWidth = 4; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(-8, -14); ctx.lineTo(-8 + legSwing, 0); ctx.moveTo(8, -14); ctx.lineTo(8 - legSwing, 0); ctx.stroke();
  // tail feathers
  ctx.fillStyle = "#8b4513";
  for (let i = -2; i <= 2; i++) {
    ctx.save(); ctx.translate(-22, -34); ctx.rotate(i * 0.32);
    ctx.beginPath(); ctx.ellipse(0, -16, 9, 20, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  ctx.fillStyle = "#c05621";
  for (let i = -1; i <= 1; i++) {
    ctx.save(); ctx.translate(-22, -34); ctx.rotate(i * 0.32);
    ctx.beginPath(); ctx.ellipse(0, -14, 5, 13, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  // body
  ctx.fillStyle = "#7a4a21";
  ctx.beginPath(); ctx.ellipse(0, -26, 26, 22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#a0662c";
  ctx.beginPath(); ctx.ellipse(0, -22, 18, 14, 0, 0, Math.PI * 2); ctx.fill();
  // wing
  ctx.fillStyle = "#5d3a17";
  ctx.beginPath(); ctx.ellipse(-4, -26, 14, 9, -0.4, 0, Math.PI * 2); ctx.fill();
  // neck + head
  ctx.fillStyle = "#8b5a2b";
  ctx.beginPath(); ctx.ellipse(20, -52, 9, 16, 0.25, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#a0662c";
  ctx.beginPath(); ctx.arc(26, -66, 11, 0, Math.PI * 2); ctx.fill();
  // wattle + beak
  ctx.fillStyle = "#c8102e";
  ctx.beginPath(); ctx.ellipse(26, -56, 4, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath(); ctx.moveTo(34, -68); ctx.lineTo(46, -64); ctx.lineTo(34, -61); ctx.closePath(); ctx.fill();
  // eye
  ctx.fillStyle = "#111"; ctx.beginPath(); ctx.arc(29, -69, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawFarmer(x, y, t) {
  const bob = Math.sin(t * 11) * 2;
  ctx.save();
  ctx.translate(x, y + bob);
  // legs
  ctx.strokeStyle = "#2f3a4a"; ctx.lineWidth = 6; ctx.lineCap = "round";
  const sw = Math.sin(t * 11) * 8;
  ctx.beginPath(); ctx.moveTo(-8, -34); ctx.lineTo(-8 + sw, 0); ctx.moveTo(8, -34); ctx.lineTo(8 - sw, 0); ctx.stroke();
  // body (overalls)
  ctx.fillStyle = "#3b5bdb";
  ctx.beginPath(); ctx.roundRect(-16, -72, 32, 40, 6); ctx.fill();
  ctx.fillStyle = "#d64545";
  ctx.beginPath(); ctx.roundRect(-16, -72, 32, 16, 6); ctx.fill();
  // head + hat
  ctx.fillStyle = "#f1c27d";
  ctx.beginPath(); ctx.arc(0, -82, 13, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#8b5a2b";
  ctx.beginPath(); ctx.ellipse(0, -92, 18, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.roundRect(-10, -106, 20, 14, 4); ctx.fill();
  // arm reaching forward
  ctx.strokeStyle = "#f1c27d"; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(10, -64); ctx.lineTo(30, -56); ctx.stroke();
  ctx.restore();
}

function drawObstacle(o) {
  const y = LANES[o.lane];
  ctx.save();
  ctx.translate(o.x, y);
  if (o.kind === "fence") {
    ctx.fillStyle = "#8b5a2b";
    ctx.fillRect(-o.w / 2, -o.h, o.w, o.h);
    ctx.fillStyle = "#a0662c";
    ctx.fillRect(-o.w / 2 - 4, -o.h - 6, o.w + 8, 8);
    ctx.fillRect(-o.w / 2 - 4, -o.h / 2 - 4, o.w + 8, 8);
    ctx.strokeStyle = "#5d3a17"; ctx.lineWidth = 2;
    ctx.strokeRect(-o.w / 2, -o.h, o.w, o.h);
  } else if (o.kind === "hay") {
    ctx.fillStyle = "#d9a441";
    ctx.beginPath(); ctx.ellipse(0, -o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#a67c1a"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, -o.h / 2, o.w / 2 - 8, o.h / 2 - 7, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -o.h / 2, o.w / 2 - 16, o.h / 2 - 13, 0, 0, Math.PI * 2); ctx.stroke();
  } else if (o.kind === "knife") {
    // blade
    ctx.fillStyle = "#cbd5e1";
    ctx.beginPath(); ctx.moveTo(-8, -o.h); ctx.lineTo(8, -o.h); ctx.lineTo(14, -o.h + 44); ctx.lineTo(0, -o.h + 62); ctx.lineTo(-14, -o.h + 44); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#64748b"; ctx.lineWidth = 2; ctx.stroke();
    // handle
    ctx.fillStyle = "#3f2d20";
    ctx.beginPath(); ctx.roundRect(-7, -o.h + 58, 14, 30, 4); ctx.fill();
    ctx.fillStyle = "#e8e8e8";
    ctx.fillRect(-7, -o.h + 58, 14, 4);
  } else if (o.kind === "oven") {
    ctx.fillStyle = "#4b5563";
    ctx.beginPath(); ctx.roundRect(-o.w / 2, -o.h, o.w, o.h, 8); ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.beginPath(); ctx.roundRect(-o.w / 2 + 10, -o.h + 14, o.w - 20, 44, 4); ctx.fill();
    // fire glow
    ctx.fillStyle = "#f97316";
    ctx.beginPath(); ctx.ellipse(0, -o.h + 36, 16, 10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fbbf24";
    ctx.beginPath(); ctx.ellipse(0, -o.h + 38, 9, 6, 0, 0, Math.PI * 2); ctx.fill();
    // knobs
    ctx.fillStyle = "#e5e7eb";
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.arc(i * 18, -o.h + 72, 4, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = "#9ca3af"; ctx.font = "bold 13px sans-serif"; ctx.textAlign = "center";
    ctx.fillText("HOT", 0, -o.h + 94);
  }
  ctx.restore();
}

function drawPickup(p) {
  const y = LANES[p.lane];
  ctx.save();
  ctx.translate(p.x, y - 18);
  if (p.kind === "corn") {
    ctx.fillStyle = "#facc15";
    ctx.beginPath(); ctx.ellipse(0, 0, 8, 14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#a16207"; ctx.lineWidth = 1.5;
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * 4, -10); ctx.lineTo(i * 4, 10); ctx.stroke(); }
    ctx.fillStyle = "#65a30d";
    ctx.beginPath(); ctx.ellipse(0, 14, 7, 4, 0, 0, Math.PI * 2); ctx.fill();
  } else if (p.kind === "feather") {
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath(); ctx.ellipse(0, 0, 7, 16, 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#92400e"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-4, 16); ctx.stroke();
  } else if (p.kind === "pumpkin") {
    ctx.fillStyle = "#ea580c";
    ctx.beginPath(); ctx.ellipse(0, 0, 16, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#9a3412"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, 0, 8, 13, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#65a30d";
    ctx.fillRect(-2, -18, 4, 7);
  }
  ctx.restore();
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate(rand(-shake, shake), rand(-shake, shake));

  // Sky.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#7ec8f7");
  sky.addColorStop(0.55, "#cfeefb");
  sky.addColorStop(0.75, "#f7d9a0");
  sky.addColorStop(1, "#f7d9a0");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Sun + clouds.
  ctx.fillStyle = "#fde68a";
  ctx.beginPath(); ctx.arc(830, 70, 36, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff7cc";
  ctx.beginPath(); ctx.arc(830, 70, 28, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  for (const c of clouds) {
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 46 * c.s, 16 * c.s, 0, 0, Math.PI * 2);
    ctx.ellipse(c.x + 28 * c.s, c.y + 4, 34 * c.s, 13 * c.s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Barn (far left background) + trees.
  ctx.fillStyle = "#b3352b";
  ctx.beginPath(); ctx.roundRect(36, 330, 120, 122, 4); ctx.fill();
  ctx.fillStyle = "#7f1d1d";
  ctx.beginPath(); ctx.moveTo(28, 332); ctx.lineTo(96, 282); ctx.lineTo(164, 332); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#f5ead9";
  ctx.beginPath(); ctx.roundRect(80, 392, 34, 60, 3); ctx.fill();
  ctx.strokeStyle = "#7f1d1d"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(80, 422); ctx.lineTo(114, 422); ctx.moveTo(97, 392); ctx.lineTo(97, 452); ctx.stroke();
  for (const t of trees) {
    ctx.fillStyle = "#7a4a21";
    ctx.fillRect(t.x - 3, 396, 6, 56);
    ctx.fillStyle = "#b45309";
    ctx.beginPath(); ctx.arc(t.x, 380, 30 * t.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#d97706";
    ctx.beginPath(); ctx.arc(t.x - 14, 392, 18 * t.s, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(t.x + 14, 392, 18 * t.s, 0, Math.PI * 2); ctx.fill();
  }

  // Ground.
  ctx.fillStyle = "#a97b3f";
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.fillStyle = "#8a6132";
  ctx.fillRect(0, GROUND_Y, W, 6);
  ctx.fillStyle = "#c9a35f";
  for (let x = -((groundOff % 48)); x < W; x += 48) {
    ctx.fillRect(x, GROUND_Y + 46, 22, 4);
  }
  // Lane guides.
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 14]);
  for (const y of [400, 456]) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.setLineDash([]);

  // Farmer (behind, left) — his x slides with the gap.
  const farmerX = lerp(-70, PLAYER_X - 84, farmerGap);
  if (farmerGap > 0.02) drawFarmer(farmerX, LANES[lane] + 6, time);

  // Pickups + obstacles + turkey.
  for (const p of pickups) drawPickup(p);
  for (const o of obstacles) drawObstacle(o);
  drawTurkey(PLAYER_X, LANES[lane] - jumpY, time);

  // Goal flag when close.
  if (distance > GOAL_M - 120) {
    const fx = W - 60 - (GOAL_M - distance) * 9 * 0.4;
    if (fx > 0) {
      ctx.strokeStyle = "#7a4a21"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(fx, GROUND_Y - 120); ctx.lineTo(fx, GROUND_Y); ctx.stroke();
      ctx.fillStyle = "#15803d";
      ctx.beginPath(); ctx.moveTo(fx, GROUND_Y - 120); ctx.lineTo(fx + 54, GROUND_Y - 104); ctx.lineTo(fx, GROUND_Y - 88); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 13px sans-serif"; ctx.textAlign = "left";
      ctx.fillText("FOREST", fx + 6, GROUND_Y - 100);
    }
  }

  // HUD.
  ctx.fillStyle = "rgba(17,24,39,0.85)";
  ctx.beginPath(); ctx.roundRect(12, 12, 300, 64, 10); ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 20px sans-serif"; ctx.textAlign = "left";
  ctx.fillText(`Score ${score}`, 24, 38);
  ctx.font = "15px sans-serif";
  ctx.fillText(`${Math.floor(distance)} m / ${GOAL_M} m`, 24, 60);
  // distance bar
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.beginPath(); ctx.roundRect(150, 48, 148, 10, 5); ctx.fill();
  ctx.fillStyle = "#4ade80";
  ctx.beginPath(); ctx.roundRect(150, 48, 148 * clamp(distance / GOAL_M, 0, 1), 10, 5); ctx.fill();
  // lives
  ctx.font = "22px sans-serif";
  ctx.fillText("♥".repeat(lives) + "♡".repeat(Math.max(0, START_LIVES - lives)), 330, 40);
  ctx.font = "13px sans-serif"; ctx.fillStyle = "#fde68a";
  ctx.fillText(muted ? "M: sound off" : "M: sound on", 330, 62);
  // farmer meter
  ctx.fillStyle = "rgba(17,24,39,0.85)";
  ctx.beginPath(); ctx.roundRect(W - 252, 12, 240, 40, 10); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = "bold 13px sans-serif";
  ctx.fillText("FARMER", W - 240, 29);
  ctx.fillStyle = "#374151";
  ctx.beginPath(); ctx.roundRect(W - 240, 34, 150, 8, 4); ctx.fill();
  ctx.fillStyle = farmerGap > 0.7 ? "#ef4444" : "#f59e0b";
  ctx.beginPath(); ctx.roundRect(W - 240, 34, 150 * farmerGap, 8, 4); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.font = "12px sans-serif";
  ctx.fillText(farmerGap > 0.7 ? "RUN!" : "behind you", W - 82, 42);

  ctx.restore();
}

// ---- loop ------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state === "playing") update(dt);
  draw();
  requestAnimationFrame(frame);
}

reset();
showOverlay();
requestAnimationFrame(frame);

// Test hook: lets a screenshot script open the end screens without playing
// a full run. It changes nothing about how the game plays.
window.__gobble = {
  endGame,
  startOrRestart,
  get state() { return state; },
  get score() { return score; },
  get distance() { return distance; },
};
