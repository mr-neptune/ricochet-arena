// Ricochet Arena replay viewer (free-for-all)
const $ = (id) => document.getElementById(id);
const cv = $('cv');
const ctx = cv.getContext('2d');

const MODEL_COLORS = { opus: '#ffb35c', sonnet: '#6cc8ff', haiku: '#ff7fb6', fable: '#a8e07a' };
const family = (model) => Object.keys(MODEL_COLORS).find((k) => model.includes(k)) || 'opus';
const prettyModel = (model) =>
  model
    .replace(/^claude-/, '')
    .replace(/-(\d+)-(\d+)$/, ' $1.$2')
    .replace(/^./, (c) => c.toUpperCase());
const shortModel = (model) => prettyModel(model).replace(/ .*/, '');

let data;
let botById = {};
let current = null; // loaded replay
let gameIndex = 0;
let playing = false;
let speed = 2;
let t = 0; // playback position in ticks
let lastNow = 0;
const cache = new Map();

function shade(hex, amt) {
  // amt > 0 mixes toward white, < 0 toward black
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt)));
  return `rgb(${ch.join(',')})`;
}
// each model's bots get three shades of the model colour
function botColor(id) {
  const b = botById[id];
  const base = MODEL_COLORS[family(b.model)];
  const k = Number(id.split('-').pop()) || 1;
  return shade(base, [0, 0, 0.5, -0.3][k] ?? 0);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function botCell(id, withId = true) {
  const b = botById[id];
  return `<span class="botcell"><i style="background:${botColor(id)}"></i>${esc(b.name)}${withId ? ` <span>${esc(shortModel(b.model))}</span>` : ''}</span>`;
}

// ---------- data ----------

async function loadIndex() {
  data = await (await fetch('data/index.json')).json();
  botById = Object.fromEntries(data.bots.map((b) => [b.id, b]));
  cv.width = data.constants.COLS * data.constants.CELL;
  cv.height = data.constants.ROWS * data.constants.CELL;
  const models = [...new Set(data.bots.map((b) => b.model))];
  const per = Math.round(data.bots.length / models.length);
  $('sub').textContent =
    `${models.map(prettyModel).join(', ')} each wrote ${per} tank AIs from the same rulebook. ` +
    `All ${data.games[0]?.bots.length ?? ''} tanks fight in every round, in a random maze where every shell ricochets and a tank can be killed by its own shot. ` +
    `The last tank standing wins; tanks still alive after 90 seconds share first place. These are replays of all ${data.games.length} rounds.`;
  $('gen').textContent = `tournament run ${new Date(data.generatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
  renderStandings();
  renderModels();
  renderKills();
  renderFilter();
  renderGames();
  renderBots();
}

async function loadGame(i) {
  const g = data.games[i];
  const key = String(g.id).padStart(3, '0');
  if (!cache.has(key)) cache.set(key, fetch(`data/games/${key}.json`).then((r) => r.json()));
  return cache.get(key);
}

// ---------- tables ----------

function renderStandings() {
  const max = Math.max(...data.standings.map((r) => r.avgPoints), 1);
  const rows = data.standings
    .map(
      (r, i) =>
        `<tr><td><span class="rank">${i + 1}</span>${botCell(r.id)}</td><td>${r.avgPoints.toFixed(2)}<span class="bar"><i style="width:${(r.avgPoints / max) * 100}%;background:${botColor(r.id)}"></i></span></td><td title="${r.soleWins} as the last tank standing">${r.wins}</td><td>${r.kills}</td><td>${r.selfKills}</td><td>${r.avgSurvival.toFixed(0)} s</td></tr>`,
    )
    .join('');
  $('standings').innerHTML = `<thead><tr><th>Bot</th><th title="Average placement points per round">Avg pts</th><th title="Rounds finished in first place (sole survivor or surviving to the time limit)">Wins</th><th>Kills</th><th title="Killed by its own shell">Self</th><th title="Average time alive">Alive</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderModels() {
  const max = Math.max(...data.models.map((m) => m.avgPoints), 1);
  $('models').innerHTML = data.models
    .map((m) => {
      const c = MODEL_COLORS[family(m.model)];
      return `<div class="modelrow"><span class="mn"><i style="background:${c}"></i>${esc(prettyModel(m.model))}</span>
        <span class="stack"><b style="width:${(m.avgPoints / max) * 100}%;background:${c}"></b></span>
        <span class="ms">${m.avgPoints.toFixed(2)} pts · ${m.wins} wins · ${m.kills} kills</span></div>`;
    })
    .join('');
}

function renderKills() {
  const ids = data.standings.map((r) => r.id);
  const head = `<thead><tr><th>Killer ↓ / victim →</th>${ids.map((id) => `<th title="${esc(botById[id].name)}"><i class="dotsm" style="background:${botColor(id)}"></i></th>`).join('')}<th>Total</th></tr></thead>`;
  let max = 1;
  for (const a of ids) for (const b of ids) max = Math.max(max, data.kills[a]?.[b] || 0);
  const body = ids
    .map((a) => {
      let total = 0;
      const cells = ids
        .map((b) => {
          if (a === b) return `<td class="self">${data.standings.find((r) => r.id === a).selfKills || '·'}</td>`;
          const n = data.kills[a]?.[b] || 0;
          total += n;
          return `<td style="background:rgba(255,207,138,${((n / max) * 0.35).toFixed(3)})">${n || ''}</td>`;
        })
        .join('');
      return `<tr><td>${botCell(a, false)}</td>${cells}<td>${total}</td></tr>`;
    })
    .join('');
  $('kills').innerHTML = head + `<tbody>${body}</tbody>`;
}

function renderFilter() {
  $('filter').innerHTML =
    '<option value="">All rounds</option>' +
    data.standings.map((r) => `<option value="${esc(r.id)}">Won by ${esc(botById[r.id].name)}</option>`).join('');
  $('filter').onchange = renderGames;
}

const winnersOf = (g) => g.bots.filter((_, i) => g.tanks[i].place === 1);

function resultText(g) {
  const w = winnersOf(g);
  if (!w.length) return 'No survivors';
  if (w.length === 1) return `${botById[w[0]].name} wins`;
  return `${w.length} survivors at time`;
}

function renderGames() {
  const f = $('filter').value;
  $('games').innerHTML = data.games
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => !f || winnersOf(g).includes(f))
    .map(({ g, i }) => {
      const w = winnersOf(g);
      const dots = w.map((id) => `<i class="dotsm" style="background:${botColor(id)}"></i>`).join('');
      const kills = g.tanks.reduce((s, x) => s + x.kills, 0);
      const selfs = g.tanks.filter((x) => x.selfKill).length;
      return `<li><button data-i="${i}" class="${i === gameIndex ? 'sel' : ''}"><span class="n">#${g.id}</span><span class="m">${dots}<b>${esc(resultText(g))}</b></span><span class="r">${(g.ticks / 60).toFixed(1)} s · ${kills} kills · ${selfs} self</span></button></li>`;
    })
    .join('');
}
$('games').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-i]');
  if (!btn) return;
  select(Number(btn.dataset.i), true);
  $('player').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

function renderBots() {
  const rec = Object.fromEntries(data.standings.map((r) => [r.id, r]));
  $('bots').innerHTML = data.standings
    .map(({ id }) => {
      const b = botById[id];
      const r = rec[id];
      return `<article class="bot"><h3><i style="background:${botColor(id)}"></i>${esc(b.name)}</h3>
        <div class="who">${esc(prettyModel(b.model))} · ${esc(b.id)}${b.repaired ? ' · fixed once in testing' : ''}</div>
        <p>${esc(b.strategy)}</p>
        <div class="rec">${r.avgPoints.toFixed(2)} avg pts · ${r.wins} wins · ${r.kills} kills · ${r.selfKills} self-kills</div>
        <details data-id="${esc(id)}"><summary>View code</summary><pre>Loading…</pre></details></article>`;
    })
    .join('');
  $('bots').querySelectorAll('details').forEach((d) =>
    d.addEventListener('toggle', async () => {
      if (!d.open || d.dataset.loaded) return;
      d.dataset.loaded = '1';
      d.querySelector('pre').textContent = await fetch(`data/bots/${d.dataset.id}.js`).then((r) => r.text());
    }),
  );
}

// ---------- player ----------

async function select(i, autoplay) {
  gameIndex = (i + data.games.length) % data.games.length;
  const g = data.games[gameIndex];
  document.querySelectorAll('.games button').forEach((b) => b.classList.toggle('sel', Number(b.dataset.i) === gameIndex));
  history.replaceState(null, '', `#round-${g.id}`);
  $('roundNo').textContent = `Round ${g.id} of ${data.games.length}`;
  $('banner').hidden = true;
  current = null;
  const replay = await loadGame(gameIndex);
  if (data.games[gameIndex] !== g) return; // another selection won the race
  current = { ...replay, colors: replay.bots.map(botColor) };
  t = 0;
  $('scrub').max = replay.ticks;
  renderRoster();
  setPlaying(autoplay);
  draw();
  loadGame(gameIndex + 1 < data.games.length ? gameIndex + 1 : 0); // prefetch
}

function renderRoster() {
  $('roster').innerHTML = current.bots
    .map((id, i) => {
      const b = botById[id];
      return `<li data-k="${i}" title="${esc(b.strategy)}"><i style="background:${current.colors[i]}"></i><span class="rn"><b>${esc(b.name)}</b><span>${esc(prettyModel(b.model))} · ${esc(b.strategy)}</span></span><span class="rs"></span></li>`;
    })
    .join('');
}

function updateRoster() {
  const items = $('roster').children;
  current.bots.forEach((_, i) => {
    const tk = current.tanks[i];
    const li = items[i];
    const kills = current.events.filter((e) => e.by === i && e.tank !== i && e.tick <= t).length;
    const dead = tk.diedAt !== null && tk.diedAt <= t;
    const finished = t >= current.ticks;
    let status = kills ? `${kills} ☠` : '';
    if (dead) {
      const ev = current.events.find((e) => e.tank === i);
      status = (ev && ev.by === i ? 'self-kill' : 'out') + (kills ? ` · ${kills} ☠` : '');
    }
    if (finished && tk.place === 1) status = `🏆${kills ? ` · ${kills} ☠` : ''}`;
    li.classList.toggle('dead', dead);
    li.querySelector('.rs').textContent = status;
  });
}

function setPlaying(p) {
  playing = p;
  $('playIcon').innerHTML = p ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  lastNow = performance.now();
}

// frame layout: [tick, (x*2, y*2, angle*100, alive) per tank, nShells, (id, owner, x*2, y*2) per shell]
function frameAt(tick) {
  const fr = current.frames;
  const n = current.bots.length;
  let lo = 0;
  let hi = fr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fr[mid][0] <= tick) lo = mid;
    else hi = mid - 1;
  }
  const a = fr[lo];
  const b = fr[Math.min(lo + 1, fr.length - 1)];
  const k = b[0] > a[0] ? Math.min(1, (tick - a[0]) / (b[0] - a[0])) : 0;
  const lerp = (x, y) => x + (y - x) * k;
  const angLerp = (x, y) => {
    let d = y - x;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return x + d * k;
  };
  const tanks = [];
  for (let i = 0; i < n; i++) {
    const o = 1 + i * 4;
    tanks.push({
      x: lerp(a[o], b[o]) / 2,
      y: lerp(a[o + 1], b[o + 1]) / 2,
      angle: angLerp(a[o + 2] / 100, b[o + 2] / 100),
      alive: (k < 1 ? a[o + 3] : b[o + 3]) === 1,
    });
  }
  const s0a = 1 + n * 4;
  const shellsB = new Map();
  for (let j = 0; j < b[s0a]; j++) shellsB.set(b[s0a + 1 + j * 4], [b[s0a + 3 + j * 4], b[s0a + 4 + j * 4]]);
  const shells = [];
  for (let j = 0; j < a[s0a]; j++) {
    const o = s0a + 1 + j * 4;
    const nb = shellsB.get(a[o]);
    // interpolate only if the shell did not jump (bounce) between samples
    const ok = nb && Math.abs(nb[0] - a[o + 2]) < 40 && Math.abs(nb[1] - a[o + 3]) < 40;
    shells.push({ owner: a[o + 1], x: (ok ? lerp(a[o + 2], nb[0]) : a[o + 2]) / 2, y: (ok ? lerp(a[o + 3], nb[1]) : a[o + 3]) / 2 });
  }
  return { tanks, shells };
}

function drawTank(tk, color) {
  const R = 11;
  ctx.save();
  ctx.translate(tk.x, tk.y);
  ctx.rotate(tk.angle);
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(-R, -R, 2 * R, 5);
  ctx.fillRect(-R, R - 5, 2 * R, 5);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.roundRect(-R + 2, -R + 4, 2 * R - 4, 2 * R - 8, 3);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0a0f28';
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(0, -1.8, R + 5, 3.6);
  ctx.fillStyle = color;
  ctx.fillRect(1, -0.9, R + 3.5, 1.8);
  ctx.restore();
}

function drawLabel(tk, i) {
  const b = botById[current.bots[i]];
  const text = `${shortModel(b.model)} · ${b.name}`;
  ctx.font = '600 13px ui-sans-serif, system-ui, sans-serif';
  const w = ctx.measureText(text).width + 10;
  let x = tk.x - w / 2;
  x = Math.max(2, Math.min(cv.width - w - 2, x));
  let y = tk.y - 34;
  if (y < 2) y = tk.y + 18;
  ctx.fillStyle = 'rgba(7,11,31,.78)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 18, 4);
  ctx.fill();
  ctx.fillStyle = current.colors[i];
  ctx.fillText(text, x + 5, y + 13.5);
}

function draw() {
  const W = cv.width;
  const H = cv.height;
  ctx.fillStyle = '#0a0f28';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,.035)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 32; x < W; x += 32) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 32; y < H; y += 32) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();
  if (!current) return;
  ctx.fillStyle = '#c9d0f5';
  ctx.shadowColor = 'rgba(143,211,255,.35)';
  ctx.shadowBlur = 6;
  for (const w of current.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
  ctx.shadowBlur = 0;

  const f = frameAt(t);
  // wrecks and fresh explosions
  f.tanks.forEach((tk, i) => {
    if (tk.alive) return;
    const diedAt = current.tanks[i].diedAt ?? 0;
    const age = t - diedAt;
    if (age < 40) {
      const r = 10 + age * 0.6;
      const g = ctx.createRadialGradient(tk.x, tk.y, 1, tk.x, tk.y, r);
      g.addColorStop(0, `rgba(255,240,200,${0.95 * (1 - age / 40)})`);
      g.addColorStop(0.45, current.colors[i]);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 1 - age / 40;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tk.x, tk.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = 'rgba(255,255,255,.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tk.x - 6, tk.y - 6);
    ctx.lineTo(tk.x + 6, tk.y + 6);
    ctx.moveTo(tk.x + 6, tk.y - 6);
    ctx.lineTo(tk.x - 6, tk.y + 6);
    ctx.stroke();
  });
  f.tanks.forEach((tk, i) => tk.alive && drawTank(tk, current.colors[i]));
  for (const s of f.shells) {
    ctx.fillStyle = '#fff';
    ctx.shadowColor = current.colors[s.owner];
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  if ($('labels').checked) f.tanks.forEach((tk, i) => tk.alive && drawLabel(tk, i));
  $('scrub').value = t;
  $('clock').textContent = `${(t / 60).toFixed(1)} s`;
  updateRoster();
}

function showBanner() {
  const g = data.games[gameIndex];
  const w = winnersOf(g);
  let title;
  let sub;
  if (w.length === 1) {
    const b = botById[w[0]];
    title = `${b.name} wins`;
    sub = `${prettyModel(b.model)} · last tank standing after ${(g.ticks / 60).toFixed(1)} s`;
  } else if (!w.length) {
    title = 'No survivors';
    sub = 'the last tanks went down together';
  } else {
    title = `${w.length} tanks survive`;
    sub = w.map((id) => botById[id].name).join(', ');
  }
  $('banner').innerHTML = `${esc(title)}<small>${esc(sub)}</small>`;
  $('banner').hidden = false;
}

let endTimer = null;
function loop(now) {
  if (playing && current) {
    const dt = Math.min(100, now - lastNow);
    t = Math.min(current.ticks, t + (dt / 1000) * 60 * speed);
    if (t >= current.ticks) {
      setPlaying(false);
      showBanner();
      if ($('autoplay').checked) {
        clearTimeout(endTimer);
        endTimer = setTimeout(() => {
          if (!playing && current && t >= current.ticks) select(gameIndex + 1, true);
        }, 2500);
      }
    }
    draw();
  }
  lastNow = now;
  requestAnimationFrame(loop);
}

$('play').onclick = () => {
  if (!current) return;
  if (t >= current.ticks) {
    t = 0;
    $('banner').hidden = true;
  }
  setPlaying(!playing);
};
$('prev').onclick = () => select(gameIndex - 1, true);
$('next').onclick = () => select(gameIndex + 1, true);
$('scrub').oninput = (e) => {
  if (!current) return;
  t = Number(e.target.value);
  if (t >= current.ticks) showBanner();
  else $('banner').hidden = true;
  draw();
};
$('labels').onchange = () => draw();
$('speed').onclick = (e) => {
  const b = e.target.closest('button[data-s]');
  if (!b) return;
  speed = Number(b.dataset.s);
  $('speed').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
};
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    $('play').click();
  } else if (e.key === 'ArrowRight') $('next').click();
  else if (e.key === 'ArrowLeft') $('prev').click();
});

const initialHash = location.hash; // select() rewrites the hash, so read it first
await loadIndex();
const m = initialHash.match(/round-(\d+)/);
const start = m ? data.games.findIndex((g) => g.id === Number(m[1])) : 0;
draw();
await select(start >= 0 ? start : 0, false);
const at = initialHash.match(/[&@]t=(\d+(?:\.\d+)?)/); // e.g. #round-12@t=30 jumps to 30 s
if (at && current) {
  t = Math.min(current.ticks, Number(at[1]) * 60);
  draw();
}
requestAnimationFrame(loop);
