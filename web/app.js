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
const WEAPON_INFO = {
  laser: { icon: '⚡', label: 'Laser', color: '#ff5d73' },
  missile: { icon: '🎯', label: 'GPS missile', color: '#ffd166' },
  shotgun: { icon: '💥', label: 'Shotgun', color: '#f78c6b' },
  mine: { icon: '💣', label: 'Mine', color: '#c792ea' },
  rocket: { icon: '🚀', label: 'Rocket', color: '#7fdbca' },
  burst: { icon: '🧨', label: 'Burst shell', color: '#ff9e3d' },
};
const ZONE_INFO = { icon: '☠️', label: 'Zone', color: '#ff4d6d' };
const CAUSE_LABEL = { zone: 'Zone', shell: 'Shell', pellet: 'Shotgun', laser: 'Laser', missile: 'GPS missile', mine: 'Mine', rocket: 'Rocket', burst: 'Burst shell', fragment: 'Burst fragment' };
// the weapon a cause of death belongs to
const weaponOf = (cause) => (cause === 'zone' ? ZONE_INFO : WEAPON_INFO[{ pellet: 'shotgun', fragment: 'burst' }[cause] || cause]);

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
    'Weapon boxes (laser, GPS missile, shotgun, mine, rocket, burst shell) drop at random spots and are announced to every tank. ' +
    (data.constants.ZONE_START
      ? `From ${data.constants.ZONE_START / data.constants.TICKS_PER_SECOND / 60} minutes a deadly zone closes in from the edges. `
      : '') +
    `The last tank standing wins; tanks still alive after ${data.constants.MAX_TICKS / data.constants.TICKS_PER_SECOND / 60} minutes are ranked by kills. These are replays of all ${data.games.length} rounds.`;
  $('gen').textContent = `tournament run ${new Date(data.generatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
  renderStandings();
  renderModels();
  renderKills();
  renderWeapons();
  renderFilter();
  renderGames();
  renderBots();
}

async function loadGame(i) {
  const g = data.games[i];
  const key = String(g.id).padStart(3, '0');
  if (!cache.has(key)) {
    cache.set(
      key,
      fetch(`data/games/${key}.json.gz`).then(async (r) => {
        if (!r.ok) throw new Error(`replay ${key}: HTTP ${r.status}`);
        const bytes = new Uint8Array(await r.arrayBuffer());
        // some servers add Content-Encoding: gzip and the browser has already inflated it
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        return JSON.parse(await new Response(stream).text());
      }),
    );
  }
  return cache.get(key);
}

// ---------- tables ----------

function renderStandings() {
  const max = Math.max(...data.standings.map((r) => r.avgPoints), 1);
  const rows = data.standings
    .map((r, i) => {
      const fav = Object.entries(r.killsBy || {}).sort((a, b) => b[1] - a[1])[0];
      return `<tr><td><span class="rank">${i + 1}</span>${botCell(r.id)}</td><td>${r.avgPoints.toFixed(2)}<span class="bar"><i style="width:${(r.avgPoints / max) * 100}%;background:${botColor(r.id)}"></i></span></td><td title="${r.soleWins} as the last tank standing">${r.wins}</td><td title="${esc(Object.entries(r.killsBy || {}).map(([k, v]) => `${CAUSE_LABEL[k] || k}: ${v}`).join(', '))}">${r.kills}${fav ? ` <span class="faint">${CAUSE_LABEL[fav[0]] === 'Shell' ? '' : weaponOf(fav[0])?.icon ?? ''}</span>` : ''}</td><td>${r.selfKills}</td><td title="Weapon boxes picked up / used">${r.pickups ?? 0}/${r.specials ?? 0}</td><td>${r.avgSurvival.toFixed(0)} s</td></tr>`;
    })
    .join('');
  $('standings').innerHTML = `<thead><tr><th>Bot</th><th title="Average placement points per round">Avg pts</th><th title="Rounds finished in first place (last tank standing, or most kills among the survivors at the time limit)">Wins</th><th>Kills</th><th title="Killed by its own weapon">Self</th><th title="Weapon boxes picked up / used">Boxes</th><th title="Average time alive">Alive</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderModels() {
  const max = Math.max(...data.models.map((m) => m.avgPoints), 1);
  $('models').innerHTML = data.models
    .map((m) => {
      const c = MODEL_COLORS[family(m.model)];
      const weaponKills = Object.entries(m.killsBy || {}).filter(([k]) => k !== 'shell').reduce((s, [, v]) => s + v, 0);
      return `<div class="modelrow"><span class="mn"><i style="background:${c}"></i>${esc(prettyModel(m.model))}</span>
        <span class="stack"><b style="width:${(m.avgPoints / max) * 100}%;background:${c}"></b></span>
        <span class="ms">${m.avgPoints.toFixed(2)} pts · ${m.kills} kills (${weaponKills} by weapons)</span></div>`;
    })
    .join('');
}

function renderWeapons() {
  const el = $('weapons');
  if (!el) return;
  const entries = Object.entries(data.causes || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map((e) => e[1]));
  const nameOf = (k) => {
    const own = k.endsWith(' (own)');
    const base = k.replace(' (own)', '');
    const w = weaponOf(base);
    return `${w ? w.icon + ' ' : '• '}${CAUSE_LABEL[base] || base}${own ? ' <span class="faint">(own)</span>' : ''}`;
  };
  const colorOf = (k) => {
    const base = k.replace(' (own)', '');
    const w = weaponOf(base);
    return w ? w.color : '#c9d0f5';
  };
  el.innerHTML = entries
    .map(([k, v]) => `<div class="modelrow"><span class="mn">${nameOf(k)}</span><span class="stack"><b style="width:${(v / max) * 100}%;background:${colorOf(k)};opacity:${k.endsWith('(own)') ? 0.5 : 1}"></b></span><span class="ms">${v}</span></div>`)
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
  if (g.reason === 'timeout') return w.length === 1 ? `${botById[w[0]].name} wins on kills` : `${w.length} tie on kills`;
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
  current.extra = prepareReplay(replay);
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
  const f = frameAt(t);
  current.bots.forEach((_, i) => {
    const tk = current.tanks[i];
    const li = items[i];
    const kills = current.events.filter((e) => e.type === 'hit' && e.by === i && e.tank !== i && e.tick <= t).length;
    const dead = tk.diedAt !== null && tk.diedAt <= t;
    const finished = t >= current.ticks;
    const ft = f.tanks[i];
    let status = '';
    if (!dead && ft.weapon) status += WEAPON_INFO[ft.weapon].icon + ' ';
    if (!dead && ft.frozen) status += '🧊 ';
    if (kills) status += `${kills}☠`;
    if (dead) {
      const ev = current.events.find((e) => e.type === 'hit' && e.tank === i);
      status = (ev && ev.by === i ? 'own ' + (CAUSE_LABEL[ev.cause] || '').toLowerCase() : 'out') + (kills ? ` · ${kills}☠` : '');
    }
    if (finished && tk.place === 1) status = `🏆${kills ? ` ${kills}☠` : ''}`;
    li.classList.toggle('dead', dead);
    li.querySelector('.rs').textContent = status.trim();
  });
}

function setPlaying(p) {
  playing = p;
  $('playIcon').innerHTML = p ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  lastNow = performance.now();
}

// frame layout: [tick, (x*2, y*2, angle*100, alive, weapon, frozen) per tank,
//                nProjectiles, (id, owner, kind, x*2, y*2) per projectile]
// kind: 0 shell, 1 pellet, 2 missile, 3 rocket, 5 burst shell, 6 fragment
const WEAPON_BY_CODE = [null, 'laser', 'missile', 'shotgun', 'mine', 'rocket', 'burst'];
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
    const o = 1 + i * 6;
    const src = k < 1 ? a : b;
    tanks.push({
      x: lerp(a[o], b[o]) / 2,
      y: lerp(a[o + 1], b[o + 1]) / 2,
      angle: angLerp(a[o + 2] / 100, b[o + 2] / 100),
      alive: src[o + 3] === 1,
      weapon: WEAPON_BY_CODE[a[o + 4]],
      frozen: a[o + 5] === 1,
    });
  }
  const s0 = 1 + n * 6;
  const nextPos = new Map();
  for (let j = 0; j < b[s0]; j++) nextPos.set(b[s0 + 1 + j * 5], [b[s0 + 4 + j * 5], b[s0 + 5 + j * 5]]);
  const shots = [];
  for (let j = 0; j < a[s0]; j++) {
    const o = s0 + 1 + j * 5;
    const x0 = a[o + 3];
    const y0 = a[o + 4];
    const nb = nextPos.get(a[o]);
    // interpolate only if the projectile did not jump (bounce) between samples
    const ok = nb && Math.abs(nb[0] - x0) < 40 && Math.abs(nb[1] - y0) < 40;
    shots.push({
      owner: a[o + 1],
      kind: a[o + 2],
      x: (ok ? lerp(x0, nb[0]) : x0) / 2,
      y: (ok ? lerp(y0, nb[1]) : y0) / 2,
      dir: nb ? Math.atan2(nb[1] - y0, nb[0] - x0) : 0,
    });
  }
  return { tanks, shots };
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
  const text = `${shortModel(b.model)} · ${b.name}${tk.weapon ? ' ' + WEAPON_INFO[tk.weapon].icon : ''}`;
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

// boxes, mines and blasts are rebuilt from events
function prepareReplay(replay) {
  const boxes = new Map();
  const mines = new Map();
  const lasers = [];
  const blasts = [];
  for (const e of replay.events) {
    if (e.type === 'spawn') boxes.set(e.id, { ...e, until: Infinity });
    else if (e.type === 'pickup' && boxes.has(e.id)) boxes.get(e.id).until = e.tick;
    else if (e.type === 'mine') mines.set(e.id, { ...e, until: e.expireAt ?? Infinity });
    else if (e.type === 'boom') {
      if (mines.has(e.id)) mines.get(e.id).until = e.tick;
      blasts.push({ tick: e.tick, x: e.x, y: e.y, r: 34, color: '#c792ea' });
    } else if (e.type === 'crash') blasts.push({ tick: e.tick, x: e.x, y: e.y, r: 16, color: '#ffd166' });
    else if (e.type === 'burst') blasts.push({ tick: e.tick, x: e.x, y: e.y, r: 40, color: '#ff9e3d' });
    else if (e.type === 'laser') lasers.push(e);
  }
  return { boxes: [...boxes.values()], mines: [...mines.values()], lasers, blasts };
}

function drawWorld() {
  const W = current.extra;
  // weapon boxes
  ctx.font = '15px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const bx of W.boxes) {
    if (t < bx.tick || t >= bx.until) continue;
    const info = WEAPON_INFO[bx.weapon];
    const pulse = 1 + 0.08 * Math.sin((t - bx.tick) / 8);
    ctx.save();
    ctx.translate(bx.x, bx.y);
    ctx.scale(pulse, pulse);
    ctx.shadowColor = info.color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = 'rgba(10,15,40,.9)';
    ctx.strokeStyle = info.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-11, -11, 22, 22, 5);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillText(info.icon, 0, 1);
    ctx.restore();
  }
  // mines
  for (const m of W.mines) {
    if (t < m.tick || t >= m.until) continue;
    const armed = t >= m.armAt;
    ctx.fillStyle = armed ? (Math.floor(t / 15) % 2 ? '#ff4d6d' : '#7a2236') : '#5d5a7a';
    ctx.beginPath();
    ctx.arc(m.x, m.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = current.colors[m.owner];
    ctx.lineWidth = 2;
    ctx.stroke();
    if (armed) {
      ctx.strokeStyle = 'rgba(255,77,109,.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 30, 0, Math.PI * 2);
      ctx.stroke();
    }
    // mines are secret in the game; the viewer labels each with its owner and time left
    if (Number.isFinite(m.until)) {
      const label = `${botById[current.bots[m.owner]].name} · ${Math.ceil((m.until - t) / 60)}s`;
      ctx.save();
      ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
      const w = ctx.measureText(label).width + 8;
      const lx = Math.max(2, Math.min(cv.width - w - 2, m.x - w / 2));
      const ly = m.y + 9;
      ctx.fillStyle = 'rgba(7,11,31,.7)';
      ctx.beginPath();
      ctx.roundRect(lx, ly, w, 13, 3);
      ctx.fill();
      ctx.fillStyle = current.colors[m.owner];
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(label, lx + 4, ly + 10);
      ctx.restore();
      ctx.font = '15px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
    }
  }
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

function drawEffects() {
  const W = current.extra;
  for (const l of W.lasers) {
    const age = t - l.tick;
    if (age < 0 || age > 24) continue;
    ctx.save();
    ctx.globalAlpha = 1 - age / 24;
    ctx.strokeStyle = '#ff5d73';
    ctx.shadowColor = '#ff5d73';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 3;
    ctx.beginPath();
    l.points.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.shadowBlur = 0;
    ctx.stroke();
    ctx.restore();
  }
  for (const b of W.blasts) {
    const age = t - b.tick;
    if (age < 0 || age > 30) continue;
    const r = b.r * (0.4 + age / 30);
    const g = ctx.createRadialGradient(b.x, b.y, 1, b.x, b.y, r);
    g.addColorStop(0, `rgba(255,240,200,${0.9 * (1 - age / 30)})`);
    g.addColorStop(0.5, b.color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 1 - age / 30;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawShot(s) {
  const c = current.colors[s.owner];
  if (s.kind === 2) {
    // GPS missile
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.dir);
    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-5, -4);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = c;
    ctx.fillRect(-9, -1.5, 4, 3);
    ctx.restore();
  } else if (s.kind === 3) {
    // rocket: body, long exhaust trail and a flickering flame
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.dir);
    const trail = ctx.createLinearGradient(-70, 0, -6, 0);
    trail.addColorStop(0, 'rgba(127,219,202,0)');
    trail.addColorStop(1, 'rgba(127,219,202,.55)');
    ctx.fillStyle = trail;
    ctx.beginPath();
    ctx.moveTo(-70, 0);
    ctx.lineTo(-6, -5);
    ctx.lineTo(-6, 5);
    ctx.closePath();
    ctx.fill();
    const flick = 0.75 + 0.25 * Math.sin(t * 1.7 + s.x);
    ctx.shadowColor = '#ffb347';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffb347';
    ctx.beginPath();
    ctx.moveTo(-6, -3.5);
    ctx.lineTo(-6 - 14 * flick, 0);
    ctx.lineTo(-6, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = '#7fdbca';
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#e8fffa';
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(4, -4.5);
    ctx.lineTo(-7, -4.5);
    ctx.lineTo(-7, 4.5);
    ctx.lineTo(4, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = c;
    ctx.fillRect(-7, -6, 4, 12);
    ctx.restore();
  } else if (s.kind === 5) {
    // burst shell: big glowing ball with a pulsing ring
    ctx.save();
    ctx.shadowColor = '#ff9e3d';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ffd7a8';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = c;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 8 + 2 * Math.sin(t / 4), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else if (s.kind === 6) {
    // fragment: short hot streak
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.dir);
    ctx.shadowColor = '#ff9e3d';
    ctx.shadowBlur = 8;
    ctx.strokeStyle = '#ffcf70';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-7, 0);
    ctx.lineTo(1.5, 0);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillStyle = s.kind === 1 ? '#ffd2b8' : '#fff';
    ctx.shadowColor = c;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.kind === 1 ? 1.6 : 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}

// shrinking zone, computed from the tick exactly as the engine does
function zoneRing(tick) {
  const k = data.constants;
  if (!k.ZONE_START || tick < k.ZONE_START) return 0;
  return Math.min(k.ZONE_MAX_RING, 1 + Math.floor((tick - k.ZONE_START) / k.ZONE_STEP));
}

function drawZone() {
  const k = data.constants;
  if (!k.ZONE_START) return null;
  const W = cv.width;
  const H = cv.height;
  const ring = zoneRing(t);
  const band = (rg) => {
    // the area outside the safe rectangle for `rg` rings
    const m = rg * k.CELL;
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(m, m, W - 2 * m, H - 2 * m);
  };
  if (ring > 0) {
    ctx.fillStyle = 'rgba(255,40,80,.16)';
    band(ring);
    ctx.fill('evenodd');
    const m = ring * k.CELL;
    ctx.strokeStyle = 'rgba(255,77,109,.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(m, m, W - 2 * m, H - 2 * m);
  }
  // warn during the 10 s before the next ring closes
  if (ring < k.ZONE_MAX_RING) {
    const nextAt = ring === 0 ? k.ZONE_START : k.ZONE_START + ring * k.ZONE_STEP;
    const left = nextAt - t;
    if (left > 0 && left <= 600) {
      const m = (ring + 1) * k.CELL;
      const blink = 0.35 + 0.35 * Math.abs(Math.sin(t / 10));
      ctx.fillStyle = `rgba(255,170,60,${0.12 * blink})`;
      band(ring + 1);
      ctx.fill('evenodd');
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = `rgba(255,170,60,${blink + 0.2})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(m, m, W - 2 * m, H - 2 * m);
      ctx.setLineDash([]);
      return `☠️ Zone closing in ${Math.ceil(left / 60)} s`;
    }
  }
  return null;
}

function drawZoneWarning(text) {
  const W = cv.width;
  ctx.font = '700 14px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(7,11,31,.8)';
  ctx.fillRect(W / 2 - 96, 6, 192, 22);
  ctx.fillStyle = '#ffb04d';
  ctx.fillText(text, W / 2, 22);
  ctx.textAlign = 'start';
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
  const zoneWarning = drawZone();
  ctx.fillStyle = '#c9d0f5';
  ctx.shadowColor = 'rgba(143,211,255,.35)';
  ctx.shadowBlur = 6;
  for (const w of current.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
  ctx.shadowBlur = 0;

  drawWorld();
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
  f.tanks.forEach((tk, i) => {
    if (!tk.alive) return;
    drawTank(tk, current.colors[i]);
    if (tk.frozen) {
      ctx.strokeStyle = 'rgba(160,220,255,.85)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tk.x, tk.y, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });
  for (const s of f.shots) drawShot(s);
  drawEffects();
  if ($('labels').checked) f.tanks.forEach((tk, i) => tk.alive && drawLabel(tk, i));
  if (zoneWarning) drawZoneWarning(zoneWarning);
  $('scrub').value = t;
  $('clock').textContent = `${(t / 60).toFixed(1)} s`;
  updateRoster();
}

function showBanner() {
  const g = data.games[gameIndex];
  const w = winnersOf(g);
  let title;
  let sub;
  const alive = g.bots.filter((_, i) => g.tanks[i].diedAt === null);
  if (g.reason === 'timeout' && alive.length > 1) {
    title = w.length === 1 ? `${botById[w[0]].name} wins on kills` : `${w.map((id) => botById[id].name).join(' & ')} tie on kills`;
    sub = `time limit · ${alive.length} survivors: ${alive.map((id) => `${botById[id].name} (${g.tanks[g.bots.indexOf(id)].kills})`).join(', ')}`;
  } else if (w.length === 1) {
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
