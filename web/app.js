// Ricochet Arena replay viewer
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

let data;
let botById = {};
let current = null; // loaded replay
let gameIndex = 0;
let playing = false;
let speed = 2;
let t = 0; // playback position in ticks
let lastNow = 0;
const cache = new Map();

function mix(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (255 - c) * amt));
  return `rgb(${ch.join(',')})`;
}
function colorsFor(game) {
  const [a, b] = game.bots.map((id) => botById[id]);
  const ca = MODEL_COLORS[family(a.model)];
  let cb = MODEL_COLORS[family(b.model)];
  // same model on both sides: lighten the second tank so they stay distinguishable
  if (family(a.model) === family(b.model)) cb = mix(cb, 0.6);
  return [ca, cb];
}

// ---------- data ----------

async function loadIndex() {
  const res = await fetch('data/index.json');
  data = await res.json();
  botById = Object.fromEntries(data.bots.map((b) => [b.id, b]));
  const models = [...new Set(data.bots.map((b) => b.model))];
  $('sub').textContent =
    `${models.map(prettyModel).join(', ')} each wrote ${Math.round(data.bots.length / models.length)} tank AIs from the same rulebook. ` +
    `They fought ${data.games.length} rounds in random mazes where every shell ricochets and a tank can be killed by its own shot. ` +
    'Every round below is a replay of the real tournament.';
  $('gen').textContent = `tournament run ${new Date(data.generatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
  renderStandings();
  renderModels();
  renderH2H();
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

function botCell(id, withModel = true) {
  const b = botById[id];
  const c = MODEL_COLORS[family(b.model)];
  return `<span class="botcell"><i style="background:${c}"></i>${esc(b.name)}${withModel ? ` <span>${esc(b.id)}</span>` : ''}</span>`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function renderStandings() {
  const rows = data.standings
    .map((r, i) => {
      const c = MODEL_COLORS[family(botById[r.id].model)];
      return `<tr><td><span class="rank">${i + 1}</span>${botCell(r.id)}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td><td title="Times this bot destroyed itself">${r.selfDestructs}</td><td>${(r.score * 100).toFixed(0)}%<span class="bar"><i style="width:${r.score * 100}%;background:${c}"></i></span></td></tr>`;
    })
    .join('');
  $('standings').innerHTML = `<thead><tr><th>Bot</th><th>W</th><th>D</th><th>L</th><th title="Self-destructs">SD</th><th>Score</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderModels() {
  $('models').innerHTML = data.models
    .map((m) => {
      const c = MODEL_COLORS[family(m.model)];
      const pct = (n) => (m.played ? (n / m.played) * 100 : 0);
      return `<div class="modelrow"><span class="mn"><i style="background:${c}"></i>${esc(prettyModel(m.model))}</span>
        <span class="stack" title="wins / draws / losses"><b style="width:${pct(m.wins)}%;background:${c}"></b><b style="width:${pct(m.draws)}%;background:rgba(255,255,255,.25)"></b></span>
        <span class="ms">${m.wins}–${m.draws}–${m.losses} · ${(m.score * 100).toFixed(0)}%</span></div>`;
    })
    .join('');
}

function renderH2H() {
  const ids = data.standings.map((r) => r.id);
  const head = `<thead><tr><th></th>${ids.map((id) => `<th title="${esc(botById[id].name)}">${esc(id)}</th>`).join('')}</tr></thead>`;
  const body = ids
    .map((a) => {
      const cells = ids
        .map((b) => {
          if (a === b) return '<td class="self">·</td>';
          const r = data.headToHead[a]?.[b];
          if (!r) return '<td class="self">–</td>';
          const cls = r.w > r.l ? 'up' : r.w < r.l ? 'down' : '';
          return `<td class="${cls}">${r.w}-${r.d}-${r.l}</td>`;
        })
        .join('');
      return `<tr><td>${botCell(a, false)}</td>${cells}</tr>`;
    })
    .join('');
  $('h2h').innerHTML = head + `<tbody>${body}</tbody>`;
}

function renderFilter() {
  $('filter').innerHTML =
    '<option value="">All bots</option>' +
    data.standings.map((r) => `<option value="${esc(r.id)}">${esc(botById[r.id].name)} (${esc(r.id)})</option>`).join('');
  $('filter').onchange = renderGames;
}

function resultText(g) {
  if (!g.winner) return g.reason === 'both destroyed' ? 'Draw: both destroyed' : 'Draw: time ran out';
  const w = botById[g.winner].name;
  return g.reason === 'self-destruct' ? `${w} wins (opponent shot itself)` : `${w} wins`;
}

function renderGames() {
  const f = $('filter').value;
  $('games').innerHTML = data.games
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => !f || g.bots.includes(f))
    .map(({ g, i }) => {
      const [a, b] = g.bots;
      const nm = (id) => {
        const cls = g.winner === null ? '' : g.winner === id ? '' : 'l';
        const tag = g.winner === id ? 'b' : 'span';
        return `<${tag} class="${cls}">${esc(botById[id].name)}</${tag}>`;
      };
      return `<li><button data-i="${i}" class="${i === gameIndex ? 'sel' : ''}"><span class="n">#${g.id}</span><span class="m">${nm(a)} <span class="l">vs</span> ${nm(b)}</span><span class="r">${esc(resultText(g))} · ${(g.ticks / 60).toFixed(1)} s</span></button></li>`;
    })
    .join('');
}
$('games').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-i]');
  if (!btn) return;
  select(Number(btn.dataset.i), true);
  $('versus').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

function renderBots() {
  const rec = Object.fromEntries(data.standings.map((r) => [r.id, r]));
  $('bots').innerHTML = data.standings
    .map(({ id }) => {
      const b = botById[id];
      const r = rec[id];
      return `<article class="bot"><h3><i style="background:${MODEL_COLORS[family(b.model)]}"></i>${esc(b.name)}</h3>
        <div class="who">${esc(b.id)} · ${esc(prettyModel(b.model))}${b.repaired ? ' · fixed once after a crash' : ''}</div>
        <p>${esc(b.strategy)}</p>
        <div class="rec">${r.wins} W · ${r.draws} D · ${r.losses} L · ${r.selfDestructs} self-destructs</div>
        <details data-id="${esc(id)}"><summary>View code</summary><pre>Loading…</pre></details></article>`;
    })
    .join('');
  $('bots').querySelectorAll('details').forEach((d) =>
    d.addEventListener('toggle', async () => {
      if (!d.open || d.dataset.loaded) return;
      d.dataset.loaded = '1';
      const txt = await fetch(`data/bots/${d.dataset.id}.js`).then((r) => r.text());
      d.querySelector('pre').textContent = txt;
    }),
  );
}

// ---------- player ----------

async function select(i, autoplay) {
  gameIndex = (i + data.games.length) % data.games.length;
  const g = data.games[gameIndex];
  document.querySelectorAll('.games button').forEach((b) => b.classList.toggle('sel', Number(b.dataset.i) === gameIndex));
  history.replaceState(null, '', `#round-${g.id}`);
  const [ca, cb] = colorsFor(g);
  const side = (id, c, r) =>
    `<div class="side${r ? ' r' : ''}"><span class="dot" style="background:${c};color:${c}"></span><div><div class="nm">${esc(botById[id].name)}</div><div class="md">${esc(prettyModel(botById[id].model))} · ${esc(id)}</div></div></div>`;
  $('versus').innerHTML = side(g.bots[0], ca) + `<div class="vs"><b>Round ${g.id}</b>of ${data.games.length}</div>` + side(g.bots[1], cb, true);
  $('banner').hidden = true;
  current = null;
  const replay = await loadGame(gameIndex);
  if (data.games[gameIndex] !== g) return; // another selection won the race
  current = { ...replay, colors: [ca, cb], walls: replay.walls };
  t = 0;
  $('scrub').max = replay.ticks;
  setPlaying(autoplay);
  draw();
  loadGame(gameIndex + 1 < data.games.length ? gameIndex + 1 : 0); // prefetch
}

function setPlaying(p) {
  playing = p;
  $('playIcon').innerHTML = p ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  lastNow = performance.now();
}

// frame layout: [tick, x0, y0, a0, alive0, x1, y1, a1, alive1, nShells, (id, owner, x, y) * n]
function frameAt(tick) {
  const fr = current.frames;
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
  const tanks = [0, 1].map((i) => {
    const o = 1 + i * 4;
    return {
      x: lerp(a[o], b[o]) / 10,
      y: lerp(a[o + 1], b[o + 1]) / 10,
      angle: angLerp(a[o + 2] / 1000, b[o + 2] / 1000),
      alive: (k < 1 ? a[o + 3] : b[o + 3]) === 1,
    };
  });
  const shellsB = new Map();
  for (let j = 0, n = b[9]; j < n; j++) shellsB.set(b[10 + j * 4], [b[12 + j * 4], b[13 + j * 4]]);
  const shells = [];
  for (let j = 0, n = a[9]; j < n; j++) {
    const id = a[10 + j * 4];
    const owner = a[11 + j * 4];
    const x0 = a[12 + j * 4];
    const y0 = a[13 + j * 4];
    const nb = shellsB.get(id);
    // only interpolate if the shell did not bounce wildly between samples
    const x = nb && Math.abs(nb[0] - x0) < 80 ? lerp(x0, nb[0]) : x0;
    const y = nb && Math.abs(nb[1] - y0) < 80 ? lerp(y0, nb[1]) : y0;
    shells.push({ owner, x: x / 10, y: y / 10 });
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
  // tracks
  ctx.globalAlpha = 0.55;
  ctx.fillRect(-R, -R, 2 * R, 5);
  ctx.fillRect(-R, R - 5, 2 * R, 5);
  ctx.globalAlpha = 1;
  // hull
  ctx.beginPath();
  ctx.roundRect(-R + 2, -R + 4, 2 * R - 4, 2 * R - 8, 3);
  ctx.fill();
  ctx.shadowBlur = 0;
  // turret and barrel
  ctx.fillStyle = '#0a0f28';
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(0, -1.8, R + 5, 3.6);
  ctx.fillStyle = color;
  ctx.fillRect(1, -0.9, R + 3.5, 1.8);
  ctx.restore();
}

function draw() {
  const W = 576;
  const H = 384;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0a0f28';
  ctx.fillRect(0, 0, W, H);
  // faint floor grid
  ctx.strokeStyle = 'rgba(255,255,255,.035)';
  ctx.lineWidth = 1;
  for (let x = 32; x < W; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }
  for (let y = 32; y < H; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  if (!current) return;
  ctx.fillStyle = '#c9d0f5';
  ctx.shadowColor = 'rgba(143,211,255,.35)';
  ctx.shadowBlur = 6;
  for (const w of current.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
  ctx.shadowBlur = 0;

  const f = frameAt(t);
  f.tanks.forEach((tk, i) => {
    if (tk.alive) drawTank(tk, current.colors[i]);
  });
  for (const s of f.shells) {
    ctx.fillStyle = '#fff';
    ctx.shadowColor = current.colors[s.owner];
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  // explosion at the end
  const end = current.ticks;
  if (t >= end - 0.01 || f.tanks.some((tk) => !tk.alive)) {
    f.tanks.forEach((tk, i) => {
      if (tk.alive) return;
      const g = ctx.createRadialGradient(tk.x, tk.y, 2, tk.x, tk.y, 26);
      g.addColorStop(0, 'rgba(255,240,200,.95)');
      g.addColorStop(0.4, current.colors[i]);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tk.x, tk.y, 26, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  $('scrub').value = t;
  $('clock').textContent = `${(t / 60).toFixed(1)} s`;
}

function showBanner() {
  const g = data.games[gameIndex];
  let sub = '';
  if (g.reason === 'self-destruct') sub = 'killed by its own ricochet';
  else if (g.reason === 'shot') sub = `in ${(g.ticks / 60).toFixed(1)} s`;
  else if (g.reason === 'timeout') sub = '60 seconds, nobody hit';
  else sub = 'both tanks hit on the same tick';
  $('banner').innerHTML = `${esc(g.winner ? `${botById[g.winner].name} wins` : 'Draw')}<small>${esc(sub)}</small>`;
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
          if (!playing && t >= current.ticks) select(gameIndex + 1, true);
        }, 2200);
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
  $('banner').hidden = t < current.ticks;
  if (t >= current.ticks) showBanner();
  draw();
};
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

await loadIndex();
const m = location.hash.match(/round-(\d+)/);
const start = m ? data.games.findIndex((g) => g.id === Number(m[1])) : 0;
draw();
// start muted on the first round, paused until the visitor presses play
await select(start >= 0 ? start : 0, false);
requestAnimationFrame(loop);
