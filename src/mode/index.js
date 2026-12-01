/**
 * MODE — team deathmatch.
 *
 * Owns the match: two teams of four (the player + 3 AI allies vs 4 AI
 * enemies), respawns, score, timer, killfeed rows, the death screen, the
 * scoreboard (hold Tab) and the end-of-match screen.
 *
 * The match does not start until the player first locks the pointer, so
 * nobody is fighting behind the loading screen. While the pause menu is open
 * the clock is stopped (time scale 0).
 *
 * Reads:  ai.spawnTeam / ai.despawn / ai.agents / ai.teamOf, player.respawnAt,
 *         weapons.refill, ui.setMatch / ui.killfeed / ui.banner, world.spawnPoints
 * Events consumed: actor:death, player:death, damage:dealt, ui:pause
 */

import * as THREE from 'three';

const KILL_LIMIT = 30;
const MATCH_TIME = 8 * 60;
const RESPAWN_AI = 5;
const RESPAWN_PLAYER = 5;
const TEAM_SIZE = 4; // per side, the player counts as one of team 0

const ALLY = { names: ['RAVEN', 'HOUND', 'GHOST'], variants: ['vanguard'] };
const ENEMY = { names: ['VIPER', 'COBRA', 'JACKAL', 'HORNET'], variants: ['irregular', 'breacher'] };

// spawn-point tags from src/world/index.js
const BASE = { 0: ['south street', 'gate'], 1: ['north street', 'north plaza'] };
const ROAM = ['market', 'mid street', 'east alley', 'west alley'];

const CSS = `
.tdm { position:fixed; inset:0; pointer-events:none; z-index:40;
  font-family: "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif;
  color: rgba(238,244,247,.95); text-shadow: 0 1px 2px rgba(0,0,0,.8), 0 0 14px rgba(0,0,0,.45);
  --friend:#8fc8ff; --enemy:#ff7a63; --amber:#ffb02a; }
.tdm-mark { position:absolute; left:0; top:0; transform:translate(-50%,-100%);
  display:flex; flex-direction:column; align-items:center; gap:2px; will-change:transform; }
.tdm-mark i { width:0; height:0; border-left:7px solid transparent; border-right:7px solid transparent;
  border-top:9px solid var(--friend); filter: drop-shadow(0 0 3px rgba(0,0,0,.9)); }
.tdm-mark span { font-size:12px; letter-spacing:.14em; color:var(--friend); font-weight:600; }
.tdm-dead { position:absolute; inset:0; display:none; align-items:center; justify-content:center;
  flex-direction:column; gap:10px; background: radial-gradient(ellipse at center, rgba(60,0,0,.15), rgba(30,0,0,.6)); }
.tdm-dead.on { display:flex; }
.tdm-dead .k { font-size:15px; letter-spacing:.3em; color: rgba(214,227,234,.7); }
.tdm-dead .n { font-size:44px; font-weight:700; letter-spacing:.06em; color: var(--enemy); }
.tdm-dead .t { font-size:18px; letter-spacing:.2em; }
.tdm-board { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
  min-width:min(560px,92vw); display:none; background: rgba(8,12,15,.82); border:1px solid rgba(255,255,255,.12);
  padding:22px 26px; backdrop-filter: blur(6px); }
.tdm-board.on { display:block; }
.tdm-board h2 { font-size:30px; letter-spacing:.12em; margin:0 0 4px; font-weight:700; }
.tdm-board .sub { font-size:14px; letter-spacing:.24em; color: rgba(214,227,234,.6); margin-bottom:16px; }
.tdm-board .cols { display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap:20px; }
.tdm-board table { width:100%; border-collapse:collapse; font-size:16px; }
.tdm-board th { text-align:left; font-weight:600; font-size:12px; letter-spacing:.2em; padding:4px 6px;
  color: rgba(214,227,234,.6); border-bottom:1px solid rgba(255,255,255,.14); }
.tdm-board td { padding:5px 6px; border-bottom:1px solid rgba(255,255,255,.06); }
.tdm-board td.num, .tdm-board th.num { text-align:right; font-variant-numeric: tabular-nums; }
.tdm-board .us th:first-child { color: var(--friend); } .tdm-board .them th:first-child { color: var(--enemy); }
.tdm-board tr.me td { color: var(--amber); }
.tdm-board tr.down td { opacity:.45; }
.tdm-board button { pointer-events:auto; margin-top:18px; font: inherit; font-size:18px; letter-spacing:.2em;
  padding:10px 26px; min-height:44px; background: var(--amber); color:#121212; border:0; cursor:pointer; text-shadow:none; font-weight:700; }
.tdm-board button:focus-visible { outline:2px solid #fff; outline-offset:3px; }
.tdm-fps { position:absolute; right:10px; bottom:6px; font-size:12px; letter-spacing:.12em;
  color: rgba(214,227,234,.55); font-variant-numeric: tabular-nums; }
.tdm-intro { position:absolute; left:50%; top:30%; transform:translateX(-50%); text-align:center;
  opacity:0; transition: opacity .5s; }
.tdm-intro.on { opacity:1; }
.tdm-intro b { display:block; font-size:46px; letter-spacing:.14em; font-weight:700; }
.tdm-intro span { font-size:16px; letter-spacing:.28em; color: rgba(214,227,234,.75); }
@media (max-width:600px){ .tdm-board .cols { grid-template-columns: minmax(0,1fr); } }
`;

export class ModeSystem {
  static id = 'tdm';
  static deps = ['ai', 'player', 'ui', 'world', 'weapons'];

  async init(ctx) {
    this.ctx = ctx;
    this.disabled = ctx.config.mode !== 'tdm' || ctx.config.deterministic;
    if (this.disabled) return;
    this.rng = ctx.rng.fork();
    this.ai = ctx.get('ai');
    this.state = 'lobby';
    this.score = [0, 0];
    this.timeLeft = MATCH_TIME;
    this.pending = []; // { team, variant, name, stats, t }
    this.roster = []; // { name, team, kills, deaths, agent|null, isPlayer }
    this.me = { name: 'YOU', team: 0, kills: 0, deaths: 0, isPlayer: true };
    this.playerDeadT = 0;
    this.lastPlayerAttacker = null;
    this.paused = false;
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();

    // Pay for the three soldier geometries now, not on the frame the match starts.
    for (const v of [...ALLY.variants, ...ENEMY.variants]) this.ai.variant(v);

    this._buildSpawns();
    this._buildDom();

    const on = (t, fn) => ctx.events.on(t, fn);
    this._off = [
      on('actor:death', (e) => this._onAgentDeath(e)),
      on('player:death', () => this._onPlayerDeath()),
      on('damage:dealt', (e) => {
        const t = e?.target;
        if (t && (t === 'player' || t.isPlayer || t === ctx.peek('player')) && e.source) {
          this.lastPlayerAttacker = e.source;
        }
      }),
      on('ui:pause', (e) => {
        this.paused = !!e?.paused;
        if (this.state === 'live') ctx.time.scale = this.paused ? 0 : 1;
      }),
    ];
    this._keyDown = (e) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        if (this.state === 'live') this._showBoard(true);
      }
    };
    this._keyUp = (e) => {
      if (e.code === 'Tab' && this.state === 'live') this._showBoard(false);
    };
    addEventListener('keydown', this._keyDown);
    addEventListener('keyup', this._keyUp);
    console.info('[tdm] ready — match starts on first pointer lock');
  }

  /* ------------------------------------------------------------ spawns -- */

  _buildSpawns() {
    const world = this.ctx.peek('world');
    const pts = world?.spawnPoints ?? [];
    const byTag = (tag) => pts.find((p) => p.tag === tag)?.position;
    this.bases = { 0: [], 1: [] };
    for (const t of [0, 1]) for (const tag of BASE[t]) { const p = byTag(tag); if (p) this.bases[t].push(p.clone()); }
    // fallback: split the spawn list by z if the tags ever change
    if (!this.bases[0].length || !this.bases[1].length) {
      const sorted = [...pts].sort((a, b) => a.position.z - b.position.z);
      this.bases[0] = sorted.slice(0, 2).map((p) => p.position.clone());
      this.bases[1] = sorted.slice(-2).map((p) => p.position.clone());
    }
    this.roam = ROAM.map(byTag).filter(Boolean).map((p) => p.clone());
    this.centre = [0, 1].map((t) => {
      const c = new THREE.Vector3();
      for (const p of this.bases[t]) c.add(p);
      return c.multiplyScalar(1 / Math.max(1, this.bases[t].length));
    });
  }

  /** The best spawn for `team`: a base point, jittered, farthest from living enemies. */
  _pickSpawn(team) {
    let best = null, bestScore = -Infinity;
    const enemies = this._enemyPositions(team);
    for (let k = 0; k < 8; k++) {
      const base = this.bases[team][k % this.bases[team].length];
      const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(0.5, 3.5);
      const p = this._v2.set(base.x + Math.cos(a) * r, base.y, base.z + Math.sin(a) * r);
      // Snap onto the walkable nav grid so nobody spawns on a crate, inside a
      // prop or up on an awning.
      const g = this.ai.grid;
      if (g) {
        const ci = g.nearest(p.x, p.z, base.y, 6, 1.4);
        if (ci >= 0) p.set(g.worldX(ci % g.nx), g.floor[ci], g.worldZ((ci / g.nx) | 0));
      }
      let d = 60;
      for (const e of enemies) d = Math.min(d, e.distanceTo(p));
      const s = d + this.rng.float();
      if (s > bestScore) { bestScore = s; best = p.clone(); }
    }
    return best;
  }

  _enemyPositions(team) {
    const out = [];
    for (const a of this.ai.agents) if (a.alive && a.team !== team) out.push(a.position);
    if (team === 1) {
      const p = this.ctx.peek('player');
      const pos = p?.position;
      if (pos && !p.dead) out.push(pos);
    }
    return out;
  }

  /** Yaw toward the other base, in the agent's convention (forward = sin, cos). */
  _faceEnemy(team, pos) {
    const c = this.centre[1 - team];
    return Math.atan2(c.x - pos.x, c.z - pos.z);
  }

  _route(team) {
    const r = [...this.roam];
    for (let i = r.length - 1; i > 0; i--) {
      const j = this.rng.int(0, i);
      [r[i], r[j]] = [r[j], r[i]];
    }
    return [...r.slice(0, 2), ...this.bases[1 - team], ...r.slice(2)].map((p) => p.clone());
  }

  _spawnAgent(entry) {
    const pos = this._pickSpawn(entry.team);
    const a = this.ai.spawnTeam(entry.team, entry.variant, pos, this._faceEnemy(entry.team, pos), {
      name: entry.name,
      squad: this.squads[entry.team],
      patrol: this._route(entry.team),
    });
    // go looking for a fight straight away instead of idling at spawn
    a.alertness = 0.6;
    entry.agent = a;
    return a;
  }

  /* ------------------------------------------------------------- match -- */

  _startMatch() {
    const ctx = this.ctx;
    for (const a of [...this.ai.agents]) this.ai.despawn(a);
    this.squads = [this.ai.createSquad(), this.ai.createSquad()];
    this.pending.length = 0;
    this.score = [0, 0];
    this.timeLeft = MATCH_TIME;
    this.me.kills = this.me.deaths = 0;
    this.roster = [this.me];
    const TEAM_SIZE = this.ctx.config.q.teamSize ?? 4;
    ALLY.names.slice(0, TEAM_SIZE - 1).forEach((name, i) =>
      this.roster.push({ name, team: 0, kills: 0, deaths: 0, variant: ALLY.variants[i % ALLY.variants.length] }));
    ENEMY.names.slice(0, TEAM_SIZE).forEach((name, i) =>
      this.roster.push({ name, team: 1, kills: 0, deaths: 0, variant: ENEMY.variants[i % ENEMY.variants.length] }));
    for (const r of this.roster) if (!r.isPlayer) this._spawnAgent(r);
    this._respawnPlayer();
    this.ai.playerActive = true;
    this.state = 'live';
    ctx.time.scale = 1;
    this.dom.board.classList.remove('on');
    this.dom.dead.classList.remove('on');
    this._intro('팀 데스매치', `${KILL_LIMIT}킬 선취 · ${MATCH_TIME / 60}분`);
    ctx.peek('ui')?.killfeed?.clear?.();
    console.info('[tdm] match started');
  }

  _respawnPlayer() {
    const p = this.ctx.peek('player');
    if (!p) return;
    const pos = this._pickSpawn(0);
    const c = this.centre[1];
    // player convention: forward = (-sin yaw, -cos yaw)
    const yaw = Math.atan2(-(c.x - pos.x), -(c.z - pos.z));
    p.respawnAt(pos, yaw);
    this.ctx.peek('weapons')?.refill?.();
    this.ctx.input.frozen = false;
    this.lastPlayerAttacker = null;
    this.ai.lastPlayerHitBy = null;
    this.dom.dead.classList.remove('on');
  }

  _endMatch() {
    this.state = 'ended';
    const ctx = this.ctx;
    ctx.input.frozen = true;
    const p = ctx.peek('player');
    if (p) p.controlEnabled = false;
    this.ai.playerActive = false;
    const won = this.score[0] > this.score[1], draw = this.score[0] === this.score[1];
    this._renderBoard(draw ? '무승부' : won ? '승리' : '패배',
      `아군 ${this.score[0]} : ${this.score[1]} 적군`, true);
    this.dom.board.classList.add('on');
    document.exitPointerLock?.();
  }

  /* ------------------------------------------------------------ deaths -- */

  _rosterOf(agent) {
    return this.roster.find((r) => r.agent === agent) ?? null;
  }

  _nameOf(src) {
    if (src == null || src === 'player' || src.isPlayer) return 'YOU';
    return src.name ?? 'SOLDIER';
  }

  _credit(killerSrc, victimTeam) {
    const kTeam = this.ai.teamOf(killerSrc);
    if (killerSrc != null && kTeam === victimTeam) return; // no team kills in this mode
    this.score[1 - victimTeam]++;
    if (killerSrc == null || killerSrc === 'player' || killerSrc.isPlayer) this.me.kills++;
    else { const r = this._rosterOf(killerSrc); if (r) r.kills++; }
  }

  _onAgentDeath(e) {
    if (this.state !== 'live') return;
    const a = e?.actor;
    const r = this._rosterOf(a);
    if (!r) return;
    r.deaths++;
    const by = e.by ?? 'player';
    this._credit(by, a.team);
    const killerTeam = this.ai.teamOf(by);
    const mine = by === 'player' || !!by?.isPlayer;
    this.ctx.peek('ui')?.killfeed?.push({
      attacker: this._nameOf(by),
      victim: r.name,
      headshot: !!e.headshot,
      mine,
      attackerFriendly: killerTeam === 0,
    });
    this.pending.push({ entry: r, t: RESPAWN_AI });
    this._checkEnd();
  }

  _onPlayerDeath() {
    if (this.state !== 'live') return;
    const by = this.lastPlayerAttacker ?? this.ai.lastPlayerHitBy ?? null;
    this.me.deaths++;
    if (by && by !== 'player') this._credit(by, 0);
    else this.score[1]++;
    this.ctx.peek('ui')?.killfeed?.push({
      attacker: by && by !== 'player' ? this._nameOf(by) : 'ENEMY',
      victim: 'YOU',
      headshot: false,
      mine: true,
      attackerFriendly: false,
    });
    const p = this.ctx.peek('player');
    if (p) p.controlEnabled = false;
    this.ctx.input.frozen = true;
    this.playerDeadT = RESPAWN_PLAYER;
    this._deathCam = {
      from: this.ctx.camera.position.clone(),
      q: this.ctx.camera.quaternion.clone(),
      t: 0,
    };
    this.dom.deadName.textContent = by && by !== 'player' ? this._nameOf(by) : '적군';
    this.dom.dead.classList.add('on');
    this._checkEnd();
  }

  _checkEnd() {
    if (this.score[0] >= KILL_LIMIT || this.score[1] >= KILL_LIMIT) this._endMatch();
  }

  /* ------------------------------------------------------------- frame -- */

  update(dt, ctx) {
    if (this.disabled) return;
    if (this.state === 'lobby') {
      if (ctx.input.pointerLocked) this._startMatch();
      return;
    }
    if (this.state === 'live') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0) this._endMatch();

      // AI respawns
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const p = this.pending[i];
        p.t -= dt;
        if (p.t > 0) continue;
        this.pending.splice(i, 1);
        if (p.entry.agent) this.ai.despawn(p.entry.agent);
        this._spawnAgent(p.entry);
      }

      // player death cam + respawn
      if (this.playerDeadT > 0) {
        this.playerDeadT -= dt;
        const dc = this._deathCam;
        if (dc) {
          dc.t = Math.min(1, dc.t + dt * 1.6);
          const e = 1 - (1 - dc.t) ** 3;
          const cam = ctx.camera;
          cam.position.copy(dc.from);
          cam.position.y -= e * 1.25;
          cam.quaternion.copy(dc.q);
          cam.rotateZ(e * 0.5);
          cam.rotateX(-e * 0.25);
        }
        this.dom.deadT.textContent = `${Math.max(1, Math.ceil(this.playerDeadT))}초 후 재배치`;
        if (this.playerDeadT <= 0) this._respawnPlayer();
      }
    }
    ctx.peek('ui')?.setMatch?.({ scoreUs: this.score[0], scoreThem: this.score[1], timeLeft: this.timeLeft, mode: 'TDM' });
  }

  lateUpdate(dt, ctx) {
    if (this.disabled) return;
    // frame counter (bottom-right) so the preset can be judged on the real machine
    this._fpsN++;
    const now = performance.now();
    if (now - this._fpsT > 500) {
      this.dom.fps.textContent = `${Math.round((this._fpsN * 1000) / (now - this._fpsT))} FPS · ${ctx.config.quality.toUpperCase()}`;
      this._fpsN = 0;
      this._fpsT = now;
    }
    this._updateMarkers(ctx);
    if (this._introT > 0) {
      this._introT -= dt;
      if (this._introT <= 0) this.dom.intro.classList.remove('on');
    }
  }

  /** Blue chevrons + callsigns over allied heads (always visible, like CoD). */
  _updateMarkers(ctx) {
    const cam = ctx.camera;
    const w = innerWidth, h = innerHeight;
    let n = 0;
    if (this.state === 'live') {
      for (const a of this.ai.agents) {
        if (!a.alive || a.team !== 0 || n >= this.dom.marks.length) continue;
        const v = this._v.set(a.position.x, a.position.y + a.height + 0.35, a.position.z);
        const dist = v.distanceTo(cam.position);
        v.project(cam);
        if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
        const m = this.dom.marks[n++];
        m.el.style.display = '';
        m.el.style.transform = `translate(${((v.x + 1) * 0.5 * w).toFixed(1)}px, ${((1 - v.y) * 0.5 * h).toFixed(1)}px) translate(-50%,-100%)`;
        m.el.style.opacity = dist > 45 ? '0.55' : '0.95';
        if (m.name !== a.name) { m.name = a.name; m.label.textContent = a.name ?? ''; }
        m.label.style.display = dist < 30 ? '' : 'none';
      }
    }
    for (let i = n; i < this.dom.marks.length; i++) this.dom.marks[i].el.style.display = 'none';
  }

  /* --------------------------------------------------------------- DOM -- */

  _buildDom() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const root = document.createElement('div');
    root.className = 'tdm';
    document.body.appendChild(root);
    const mk = (tag, cls, parent, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      parent.appendChild(e);
      return e;
    };
    const marks = [];
    for (let i = 0; i < 4; i++) {
      const el = mk('div', 'tdm-mark', root);
      mk('i', null, el);
      const label = mk('span', null, el, '');
      el.style.display = 'none';
      marks.push({ el, label, name: '' });
    }
    const dead = mk('div', 'tdm-dead', root);
    mk('div', 'k', dead, '처치당함');
    const deadName = mk('div', 'n', dead, '');
    const deadT = mk('div', 't', dead, '');
    const board = mk('div', 'tdm-board', root);
    const intro = mk('div', 'tdm-intro', root);
    const fps = mk('div', 'tdm-fps', root, '');
    this.dom = { root, style, marks, dead, deadName, deadT, board, intro, fps };
    this._fpsN = 0;
    this._fpsT = performance.now();
  }

  _intro(title, sub) {
    const i = this.dom.intro;
    i.replaceChildren();
    const b = document.createElement('b');
    b.textContent = title;
    const s = document.createElement('span');
    s.textContent = sub;
    i.append(b, s);
    i.classList.add('on');
    this._introT = 3.2;
  }

  _showBoard(on) {
    if (on) this._renderBoard('스코어보드', `아군 ${this.score[0]} : ${this.score[1]} 적군 · 목표 ${KILL_LIMIT}`, false);
    this.dom.board.classList.toggle('on', on);
  }

  _renderBoard(title, sub, withButton) {
    const b = this.dom.board;
    b.replaceChildren();
    const h = document.createElement('h2');
    h.textContent = title;
    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = sub;
    const cols = document.createElement('div');
    cols.className = 'cols';
    for (const team of [0, 1]) {
      const t = document.createElement('table');
      t.className = team === 0 ? 'us' : 'them';
      const head = t.insertRow();
      for (const [txt, cls] of [[team === 0 ? '아군' : '적군', ''], ['킬', 'num'], ['데스', 'num']]) {
        const th = document.createElement('th');
        th.textContent = txt;
        if (cls) th.className = cls;
        head.appendChild(th);
      }
      const rows = this.roster.filter((r) => r.team === team).sort((a, c) => c.kills - a.kills);
      for (const r of rows) {
        const tr = t.insertRow();
        if (r.isPlayer) tr.className = 'me';
        const alive = r.isPlayer ? !this.ctx.peek('player')?.dead : r.agent?.alive;
        if (!alive) tr.classList.add('down');
        const c0 = tr.insertCell(); c0.textContent = r.name;
        const c1 = tr.insertCell(); c1.textContent = String(r.kills); c1.className = 'num';
        const c2 = tr.insertCell(); c2.textContent = String(r.deaths); c2.className = 'num';
      }
      cols.appendChild(t);
    }
    b.append(h, s, cols);
    if (withButton) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '다시 하기';
      btn.addEventListener('click', () => {
        this.dom.board.classList.remove('on');
        this.ctx.input.requestPointerLock?.();
        this._startMatch();
      });
      b.appendChild(btn);
    }
  }

  dispose() {
    for (const off of this._off ?? []) off?.();
    removeEventListener('keydown', this._keyDown);
    removeEventListener('keyup', this._keyUp);
    this.dom?.root.remove();
    this.dom?.style.remove();
  }
}
