// Race viewer: plays one race in the browser with the simulator's engine and
// draws it from above, move by move, with every driver's values.

import { buildTrack } from '../src/board.js';
import { FIELDS, SCENARIOS } from '../src/config.js';
import { createRng } from '../src/dice.js';
import { Race } from '../src/race.js';
import { HOUSE_RULES, HOUSE_RULE_TEXT, buildRules, conflict } from '../src/rules.js';

const CAR_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#2bb5c8', '#d4a000', '#f032e6', '#7a5c2e', '#222f3e'];
const SQUARE_COLORS = { straight: '#bcc3cc', 1: '#f2c14e', 2: '#f29e4c', 3: '#e4572e', pit: '#9dbbe0', box: '#5b8bc4' };
const PARTS = ['tyres', 'brakes', 'gearbox', 'body', 'engine', 'handling'];
const MAX_LOG = 150;

const $ = (id) => document.getElementById(id);
const ui = {
  form: $('setup'), track: $('track'), preset: $('preset'), field: $('field'), laps: $('laps'), seed: $('seed'),
  rules: $('rules'), houseRules: $('houseRules'), rulesSummary: $('rulesSummary'), newRace: $('new'),
  dice: $('dice'), canvas: $('canvas'), play: $('play'), step: $('step'), speed: $('speed'), speedValue: $('speedValue'),
  status: $('status'), drivers: document.querySelector('#drivers tbody'), log: $('log'),
};

const trackTexts = new Map(); // name -> file text
let trackNames = [];
let race = null;     // the Race being shown
let turns = null;    // its play() generator
let view = null;     // drawing geometry for the track
let playing = false;
let finished = false;
let selected = null; // car id highlighted
let lastMove = null; // { car, from, to }
const lastRoll = new Map(); // car id -> last roll
const chosen = new Set();   // house rules picked

// ---------- set-up ----------

async function init() {
  trackNames = await (await fetch('/api/tracks')).json();
  for (const name of trackNames) ui.track.add(new Option(name, name));
  ui.preset.add(new Option('custom', ''));
  for (const name of Object.keys(SCENARIOS)) ui.preset.add(new Option(name, name));
  ui.preset.addEventListener('change', () => {
    if (ui.preset.value) setRules(SCENARIOS[ui.preset.value]);
  });
  for (const name of Object.keys(HOUSE_RULES)) {
    const chip = document.createElement('button');
    Object.assign(chip, { type: 'button', className: 'chip', textContent: name, title: HOUSE_RULE_TEXT[name] ?? '' });
    chip.dataset.rule = name;
    chip.addEventListener('click', () => toggleRule(name));
    ui.houseRules.append(chip);
  }
  ui.rules.open = window.innerWidth > 640;
  ui.form.addEventListener('input', () => ui.newRace.classList.add('pending'));
  for (const name of Object.keys(FIELDS)) ui.field.add(new Option(name, name));
  ui.field.value = 'smart'; // the field for players who know the game
  ui.form.addEventListener('submit', (e) => { e.preventDefault(); newRace(); });
  ui.dice.addEventListener('click', () => { ui.seed.value = 1 + Math.floor(Math.random() * 99999); newRace(); });
  ui.play.addEventListener('click', togglePlay);
  ui.step.addEventListener('click', () => { pause(); advance(1); draw(); });
  ui.speed.addEventListener('input', showSpeed);
  ui.drivers.addEventListener('click', (e) => {
    const row = e.target.closest('tr');
    if (row) selected = selected === +row.dataset.car ? null : +row.dataset.car;
    draw();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    if (e.code === 'ArrowRight') { pause(); advance(1); draw(); }
  });
  new ResizeObserver(() => { view = race && layout(race.track); draw(); }).observe(ui.canvas);
  showSpeed();
  setRules(['straight-stop', 'engine-boost']); // how the group plays
  await newRace();
  requestAnimationFrame(loop);
}

async function loadTrackText(name) {
  if (!trackTexts.has(name)) trackTexts.set(name, await (await fetch(`/tracks/${name}.dat`)).text());
  return trackTexts.get(name);
}

/** A new race from the form: the same seed gives the same race. */
async function newRace() {
  pause();
  const rng = createRng(Number(ui.seed.value) || 1);
  const name = ui.track.value === 'random' ? rng.pick(trackNames) : ui.track.value;
  const track = buildTrack(name, await loadTrackText(name));
  const houseRules = pickedRules();
  const rules = buildRules(houseRules, Number(ui.laps.value) ? { laps: Number(ui.laps.value) } : {});
  race = new Race(track, rules, rng.shuffle(FIELDS[ui.field.value](rng)), rng);
  race.onEvent = logEvent;
  turns = race.play();
  finished = false;
  selected = null;
  lastMove = null;
  lastRoll.clear();
  ui.log.replaceChildren();
  view = layout(track);
  ui.newRace.classList.remove('pending');
  log(0, null, `${name} · ${houseRules.join(', ') || 'official rules'} · ${rules.laps} laps · seed ${ui.seed.value}`);
  draw();
}

// ---------- house rules ----------

/** The picked house rules, in the order of HOUSE_RULES. */
function pickedRules() {
  return Object.keys(HOUSE_RULES).filter((name) => chosen.has(name));
}

/** Picks a rule, dropping the ones that change the same setting; or drops it. */
function toggleRule(name) {
  if (chosen.has(name)) chosen.delete(name);
  else {
    for (const other of [...chosen]) if (conflict(name, other)) chosen.delete(other);
    chosen.add(name);
  }
  showRules();
}

function setRules(names) {
  chosen.clear();
  names.forEach((name) => chosen.add(name));
  showRules();
}

function showRules() {
  for (const chip of ui.houseRules.children) chip.setAttribute('aria-pressed', String(chosen.has(chip.dataset.rule)));
  const picked = pickedRules();
  const preset = Object.keys(SCENARIOS).find((name) => SCENARIOS[name].length === picked.length && SCENARIOS[name].every((r) => chosen.has(r)));
  ui.preset.value = preset ?? '';
  ui.rulesSummary.textContent = picked.length ? picked.join(', ') : 'none (official rules)';
  ui.newRace.classList.add('pending');
}

// ---------- playing ----------

/** Moves per second from the slider: 0.5 to about 500, on a log scale. */
function speed() { return 0.5 * 2 ** (Number(ui.speed.value) / 10); }

function showSpeed() {
  const s = speed();
  ui.speedValue.textContent = `${s < 10 ? s.toFixed(1) : Math.round(s)} moves/s`;
}

function togglePlay() {
  if (finished) return;
  playing = !playing;
  ui.play.textContent = playing ? '❚❚' : '▶';
}

function pause() {
  playing = false;
  ui.play.textContent = '▶';
}

/** Plays `moves` car turns. */
function advance(moves) {
  for (let i = 0; i < moves && !finished; i++) {
    const before = race.cars.map((c) => c.node);
    const { done, value } = turns.next();
    if (done) {
      finished = true;
      pause();
      logResult();
      break;
    }
    const { car } = value;
    lastMove = { car: car.id, from: before[car.id], to: car.node };
  }
}

let previous = 0;
let owed = 0; // moves due but not played yet
function loop(time) {
  const seconds = Math.min(0.25, (time - previous) / 1000);
  previous = time;
  if (playing) {
    owed += seconds * speed();
    const moves = Math.floor(owed);
    owed -= moves;
    if (moves) { advance(Math.min(moves, 400)); draw(); }
  } else owed = 0;
  requestAnimationFrame(loop);
}

// ---------- race log ----------

function logEvent(type, car, details) {
  const t = race.turn;
  switch (type) {
    case 'roll': lastRoll.set(car.id, `${details.roll}`); break;
    case 'stall': log(t, car, 'stalls at the start', 'bad'); break;
    case 'jump': log(t, car, 'great start: +4 squares', 'good'); break;
    case 'slipstream': log(t, car, `slipstream +${details.squares}`, 'good'); break;
    case 'repair': log(t, car, `slow stop: repairs ${details.parts.join(', ') || 'nothing'}`); break;
    case 'boost': log(t, car, `engine point: +${details.squares} squares`); break;
    case 'spin': log(t, car, 'spins! back to 1st gear', 'bad'); break;
    case 'damage': log(t, car, `loses a ${details.part} point`, 'bad'); break;
    case 'pit': log(t, car, `pit stop: tyres back to ${details.tyres}`); break;
    case 'out': log(t, car, `out of the race (${details.reason})`, 'bad'); break;
    case 'finish': log(t, car, 'crosses the finish line', 'good'); break; // the order is settled at the end (same turn: by distance)
  }
}

function log(turn, car, text, kind = '') {
  const li = document.createElement('li');
  li.innerHTML = `<span class="turn">${turn ? `T${turn}` : ''}</span>`
    + (car ? `<span class="dot" style="background:${colorOf(car)}"></span><b>#${car.id + 1}</b> ` : '');
  const span = document.createElement('span');
  span.className = kind;
  span.textContent = car ? `${car.bot.name}: ${text}` : text;
  li.append(span);
  ui.log.prepend(li);
  while (ui.log.children.length > MAX_LOG) ui.log.lastChild.remove();
}

function logResult() {
  const order = race.standings().filter((c) => c.state === 'finished').map((c, i) => `${i + 1}. #${c.id + 1}`).join('  ');
  log(race.turn, null, `Race over after ${race.turn} turns. Order: ${order || 'nobody finished'}`, 'good');
}

// ---------- drawing ----------

const colorOf = (car) => CAR_COLORS[car.id % CAR_COLORS.length];

/** Fits the board in the canvas: scale, offset and the size of a square. */
function layout(track) {
  const rect = ui.canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  ui.canvas.width = Math.max(1, Math.round(rect.width * dpr));
  ui.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const linked = linkedSquares(track);
  const xs = [...linked].map((n) => track.xy[n][0]);
  const ys = [...linked].map((n) => track.xy[n][1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // on small screens the canvas takes the track's proportions (see style.css)
  ui.canvas.style.setProperty('--track-ratio', `${(maxX - minX + 60) / (maxY - minY + 60)}`);
  const pad = 30;
  const scale = Math.min((rect.width - 2 * pad) / (maxX - minX || 1), (rect.height - 2 * pad) / (maxY - minY || 1));
  const offsetX = (rect.width - (maxX - minX) * scale) / 2 - minX * scale;
  const offsetY = (rect.height - (maxY - minY) * scale) / 2 - minY * scale;
  // a square's size: the typical distance between linked squares
  const steps = [];
  for (let n = 0; n < track.size; n += 3) {
    const c = track.children[n][0];
    if (c !== undefined) steps.push(Math.hypot(track.xy[c][0] - track.xy[n][0], track.xy[c][1] - track.xy[n][1]));
  }
  steps.sort((a, b) => a - b);
  const square = (steps[steps.length >> 1] || 20) * scale;
  const at = (n) => [track.xy[n][0] * scale + offsetX, track.xy[n][1] * scale + offsetY];
  return { dpr, square, at, background: renderTrack(track, linked, at, square, dpr) };
}

/** The track itself, drawn once on its own canvas. */
function renderTrack(track, linked, at, square, dpr) {
  const canvas = document.createElement('canvas');
  canvas.width = ui.canvas.width;
  canvas.height = ui.canvas.height;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  for (const n of linked) {
    const [x, y] = at(n);
    const next = track.straightChild[n] >= 0 ? track.straightChild[n] : track.children[n][0] ?? n;
    const [nx, ny] = at(next);
    const angle = next === n ? 0 : Math.atan2(ny - y, nx - x);
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.fillStyle = squareColor(track, n);
    roundRect(g, -square * 0.45, -square * 0.42, square * 0.9, square * 0.84, square * 0.15);
    g.fill();
    g.restore();
  }
  // finish line
  g.fillStyle = '#23262b';
  for (const n of finishSquares(track)) {
    const [x, y] = at(n);
    g.beginPath();
    g.arc(x, y, square * 0.18, 0, Math.PI * 2);
    g.fill();
  }
  // corners: the number of stops, as on the board's flags
  g.font = `700 ${Math.max(10, square * 0.75)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const curve of track.curves) {
    const [sx, sy] = curve.squares.map(at).reduce(([ax, ay], [x, y]) => [ax + x, ay + y], [0, 0]);
    const [x, y] = [sx / curve.squares.length, sy / curve.squares.length];
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.beginPath();
    g.arc(x, y, square * 0.55, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#23262b';
    g.fillText(String(curve.stops), x, y + 1);
  }
  return canvas;
}

/** Squares linked to others (the files also hold unused, blocked squares). */
function linkedSquares(track) {
  const linked = new Set();
  track.children.forEach((list, n) => { if (list.length) linked.add(n); list.forEach((c) => linked.add(c)); });
  return linked;
}

function finishSquares(track) {
  return track.grid.length ? track.xy.map((_, n) => n).filter((n) => track.dist[n] === 0 && !track.isPit(n)) : [];
}

function squareColor(track, n) {
  if (track.isPit(n)) return track.boxes.includes(n) ? SQUARE_COLORS.box : SQUARE_COLORS.pit;
  const curve = track.curveAt(n);
  return curve ? SQUARE_COLORS[curve.stops] ?? SQUARE_COLORS[3] : SQUARE_COLORS.straight;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function draw() {
  if (!race || !view) return;
  const g = ui.canvas.getContext('2d');
  const { dpr, square, at } = view;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, ui.canvas.width, ui.canvas.height);
  g.drawImage(view.background, 0, 0);
  g.scale(dpr, dpr);

  // damage markers
  g.strokeStyle = '#23262b';
  g.lineWidth = Math.max(1.5, square * 0.12);
  race.markers.forEach((marker, n) => {
    if (!marker) return;
    const [x, y] = at(n);
    const r = square * 0.3;
    g.beginPath();
    g.moveTo(x - r, y - r); g.lineTo(x + r, y + r);
    g.moveTo(x + r, y - r); g.lineTo(x - r, y + r);
    g.stroke();
  });

  // the last move
  if (lastMove && lastMove.from !== lastMove.to) {
    const [x1, y1] = at(lastMove.from);
    const [x2, y2] = at(lastMove.to);
    g.strokeStyle = CAR_COLORS[lastMove.car % CAR_COLORS.length];
    g.globalAlpha = 0.45;
    g.lineWidth = square * 0.25;
    g.setLineDash([square * 0.4, square * 0.3]);
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  // cars (a few side by side when they share a square: ghosts in the pits)
  const onSquare = new Map();
  for (const car of race.cars) {
    if (car.state === 'out') continue;
    const k = onSquare.get(car.node) ?? 0;
    onSquare.set(car.node, k + 1);
    const [x, y] = at(car.node);
    drawCar(g, car, x + k * square * 0.35, y - k * square * 0.35, square);
  }
  // retired cars: a grey cross where they stopped
  for (const car of race.cars.filter((c) => c.state === 'out')) {
    const [x, y] = at(car.node);
    g.fillStyle = 'rgba(35,38,43,0.35)';
    g.beginPath(); g.arc(x, y, square * 0.5, 0, Math.PI * 2); g.fill();
  }

  renderDrivers();
  const racing = race.cars.filter((c) => race.isRacing(c)).length;
  const lap = Math.max(1, ...race.cars.filter((c) => race.isRacing(c)).map((c) => c.laps + 1));
  ui.status.textContent = finished ? `Finished · ${race.turn} turns`
    : `Turn ${race.turn} · lap ${Math.min(lap, race.rules.laps)}/${race.rules.laps} · ${racing} racing`;
}

function drawCar(g, car, x, y, square) {
  const r = Math.max(6, square * 0.52);
  const moving = lastMove?.car === car.id;
  g.globalAlpha = car.state === 'box' || car.state === 'wait' || car.state === 'finished' ? 0.55 : 1;
  if (car.id === selected || moving) {
    g.strokeStyle = car.id === selected ? '#23262b' : colorOf(car);
    g.lineWidth = Math.max(2, square * 0.15);
    g.beginPath(); g.arc(x, y, r + square * 0.25, 0, Math.PI * 2); g.stroke();
  }
  g.fillStyle = colorOf(car);
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = Math.max(1, square * 0.08);
  g.stroke();
  g.fillStyle = '#fff';
  g.font = `700 ${Math.max(9, r * 1.1)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(car.id + 1), x, y + 1);
  g.globalAlpha = 1;
}

// ---------- drivers table ----------

function renderDrivers() {
  const rows = race.standings().map((car, i) => {
    const cells = PARTS.map((part) => wearCell(car.wear[part], car.setup[part])).join('');
    const state = car.state === 'out' ? `out: ${car.outReason}` : car.state === 'wait' ? 'pits (wait)' : car.state === 'lane' ? 'pit lane' : car.state;
    const classes = [car.id === selected && 'selected', lastMove?.car === car.id && 'moving', car.state === 'out' && 'out'].filter(Boolean).join(' ');
    return `<tr data-car="${car.id}" class="${classes}">
      <td>${car.state === 'out' ? '–' : i + 1}</td>
      <td><span class="swatch" style="background:${colorOf(car)}">${car.id + 1}</span></td>
      <td class="bot" title="${escape(car.bot.name)}">${escape(car.bot.name)}</td>
      <td>${car.gear || '–'}</td>
      <td>${Math.max(1, Math.min(car.laps + 1, race.rules.laps))}/${race.rules.laps}</td>
      ${cells}
      <td>${car.pits}</td>
      <td>${lastRoll.get(car.id) ?? ''}</td>
      <td>${state}</td>
    </tr>`;
  });
  ui.drivers.innerHTML = rows.join('');
}

function wearCell(left, full) {
  const cls = left <= 0 ? 'zero' : left === 1 ? 'last' : left <= full / 3 ? 'low' : '';
  return `<td class="${cls}">${left}/${full}</td>`;
}

function escape(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

init();
