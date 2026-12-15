/*
 * scene.js — the pilot's visual engine (visual schema bluewire-visual/3).
 *
 * It consumes ONLY pipeline/02-visual.json. A scene is a set of positioned entities
 * (container / card / actor) plus notes and flows. The state is built by replaying the
 * ops of each step, so the DOM at step N is a pure function of steps 0..N-1 + the current step:
 *   show / hide        an entity appears or disappears
 *   set                label / badge change (with a pulse)
 *   state              normal | active | good | warn | bad | off
 *   note               an annotation chip with exact text + box
 *   note-remove        remove a note
 *   flow               an animated packet along a curve (via waypoints) with a label and a result (ok | blocked)
 *   focus              spotlight targets, dim the rest (transient; not a state change on its own)
 */
import { iconSvg } from './icons.js';

const TONES = { blue: '#2456d6', teal: '#0d8a82', violet: '#6444c9', amber: '#ad670b', rose: '#b93a55', green: '#2b7f4a', slate: '#58657a' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const center = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2];

function clipToBox(box, target) {
  const [x, y, w, h] = box;
  const cx = x + w / 2, cy = y + h / 2;
  const dx = target[0] - cx, dy = target[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const tx = dx ? (w / 2) / Math.abs(dx) : Infinity;
  const ty = dy ? (h / 2) / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

/** Catmull-Rom spline through the points, as cubic beziers, with an arc-length-ish sampler. */
function makeCurve(points) {
  const pts = points.map((p) => [p[0], p[1]]);
  const n = pts.length;
  const segs = [];
  let length = 0;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    segs.push({ p1, c1, c2, p2 });
    length += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  }
  const d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} ` + segs.map((s) => `C ${s.c1[0].toFixed(1)} ${s.c1[1].toFixed(1)}, ${s.c2[0].toFixed(1)} ${s.c2[1].toFixed(1)}, ${s.p2[0].toFixed(1)} ${s.p2[1].toFixed(1)}`).join(' ');
  const at = (t) => {
    const u = clamp01(t) * segs.length;
    const i = Math.min(segs.length - 1, Math.floor(u));
    const lt = u - i, s = segs[i];
    const a = (1 - lt) ** 3, b = 3 * (1 - lt) ** 2 * lt, c = 3 * (1 - lt) * lt * lt, dd = lt ** 3;
    return [a * s.p1[0] + b * s.c1[0] + c * s.c2[0] + dd * s.p2[0], a * s.p1[1] + b * s.c1[1] + c * s.c2[1] + dd * s.p2[1]];
  };
  return { d, at, length };
}

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m6 6 12 12M18 6 6 18"/></svg>';

export class SceneView {
  constructor(mount, visual) {
    this.mount = mount;
    this.visual = visual;
    this.W = visual.canvas.w;
    this.H = visual.canvas.h;
    this.entitySpecs = new Map((visual.entities || []).map((e) => [e.id, e]));
    this.depthOf = (spec) => { let d = 0, p = spec.parent; while (p && this.entitySpecs.has(p)) { d++; p = this.entitySpecs.get(p).parent; } return d; };

    this.root = document.createElement('div');
    this.root.className = 'scene-viewport';
    this.stage = document.createElement('div');
    this.stage.className = 'scene-stage';
    this.stage.style.width = `${this.W}px`;
    this.stage.style.height = `${this.H}px`;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'scene-flow-svg');
    this.svg.setAttribute('viewBox', `0 0 ${this.W} ${this.H}`);
    this.entLayer = document.createElement('div');
    this.entLayer.className = 'scene-entities';
    this.flowLayer = document.createElement('div');
    this.flowLayer.className = 'scene-flows';
    this.noteLayer = document.createElement('div');
    this.noteLayer.className = 'scene-notes';
    this.stage.append(this.entLayer, this.svg, this.noteLayer, this.flowLayer);
    this.root.append(this.stage);
    mount.append(this.root);

    this.els = new Map();       // id -> { el, labelEl, badgeEl }
    this.rt = new Map();        // runtime entity state
    this.noteEls = new Map();   // id -> el
    this.token = 0;
    this.flowRaf = 0;
    this.scale = 1;
    this.alignMinX = null;
    this._build();
    this._resize();
    new ResizeObserver(() => this._resize()).observe(this.root);
  }

  _resize() {
    const w = Math.max(240, this.root.clientWidth || this.mount.clientWidth || 900);
    const raw = w / this.W;
    // Small screens: keep labels legible and let the figure scroll sideways instead of shrinking to ants.
    const MIN_SCALE = 0.62;
    const s = raw >= 1 ? Math.min(1.12, raw) : Math.max(MIN_SCALE, raw);
    this.scale = s;
    this.stage.style.transform = `scale(${s})`;
    this.root.style.height = `${Math.round(this.H * s)}px`;
    const scrolls = Math.round(this.W * s) > w + 2;
    this.root.style.overflowX = scrolls ? 'auto' : 'hidden';
    this.root.style.overflowY = 'hidden';
    if (scrolls && this.alignMinX != null) this._alignScroll(true);
    else if (!scrolls) this.root.scrollLeft = 0;
  }

  /** On narrow screens the figure scrolls sideways; slide it so the left edge of what is visible sits in view. */
  _alignScroll(instant) {
    const w = this.root.clientWidth;
    const contentW = this.W * this.scale;
    if (contentW <= w + 2) { this.root.scrollLeft = 0; return; }
    const left = Math.max(0, Math.min(contentW - w, (this.alignMinX ?? 0) * this.scale - 10));
    if (instant) this.root.scrollLeft = left;
    else this.root.scrollTo({ left, behavior: 'smooth' });
  }

  _build() {
    for (const spec of this.visual.entities || []) {
      const el = document.createElement('div');
      const tone = TONES[spec.tone] || TONES.blue;
      el.dataset.id = spec.id;
      const box = spec.box;
      el.style.left = `${box[0]}px`; el.style.top = `${box[1]}px`;
      el.style.width = `${box[2]}px`; el.style.height = `${box[3]}px`;
      el.style.setProperty('--tone', tone);
      const zBase = this.depthOf(spec) * 2;
      if (spec.kind === 'container') {
        el.className = `ent ent-container tone-${spec.tone}`;
        el.style.zIndex = String(1 + zBase);
        el.innerHTML = `<div class="ent-head">${spec.icon ? `<span class="ent-ico">${iconSvg(spec.icon)}</span>` : ''}<span class="ent-label"></span>${spec.badge !== undefined ? '<span class="ent-badge"></span>' : ''}${spec.sub ? '<span class="ent-sub"></span>' : ''}</div>`;
      } else {
        el.className = `ent ent-${spec.kind} tone-${spec.tone}`;
        el.style.zIndex = String(2 + zBase);
        el.innerHTML = `<span class="ent-ico">${iconSvg(spec.icon || 'box')}</span><span class="ent-txt"><span class="ent-label"></span><span class="ent-badge"></span></span>`;
      }
      this.entLayer.append(el);
      const rec = { el, labelEl: el.querySelector('.ent-label'), badgeEl: el.querySelector('.ent-badge'), subEl: el.querySelector('.ent-sub') };
      this.els.set(spec.id, rec);
      const init = { visible: !spec.hidden, state: 'normal', label: spec.label || '', badge: spec.badge || '', sub: spec.sub || '' };
      this.rt.set(spec.id, init);
      this._renderEntity(spec.id, init);
    }
    // start hidden: kill transitions for the very first paint
    this.root.classList.add('is-boot');
    requestAnimationFrame(() => requestAnimationFrame(() => this.root.classList.remove('is-boot')));
  }

  _renderEntity(id, rt, { pulse = false } = {}) {
    const rec = this.els.get(id);
    if (!rec) return;
    rec.el.classList.toggle('is-visible', !!rt.visible);
    if (rt.state && rt.state !== 'normal') rec.el.dataset.state = rt.state; else delete rec.el.dataset.state;
    rec.labelEl.textContent = rt.label;
    if (rec.badgeEl) {
      rec.badgeEl.textContent = rt.badge || '';
      rec.badgeEl.style.display = rt.badge ? '' : 'none';
    }
    if (rec.subEl) {
      rec.subEl.textContent = rt.sub || '';
      rec.subEl.style.display = rt.sub ? '' : 'none';
    }
    if (pulse) {
      rec.el.classList.remove('is-pulse'); void rec.el.offsetWidth; rec.el.classList.add('is-pulse');
    }
  }

  /* ---------- deterministic base state after the first `upto` steps ---------- */
  _computeState(upto) {
    const ents = new Map();
    for (const spec of this.visual.entities || []) {
      ents.set(spec.id, { visible: !spec.hidden, state: 'normal', label: spec.label || '', badge: spec.badge || '', sub: spec.sub || '' });
    }
    const notes = new Map(); // id -> op spec (persisting notes)
    const steps = this.visual.steps || [];
    for (let k = 0; k < upto; k++) {
      for (const op of steps[k].ops || []) {
        const r = ents.get(op.target);
        switch (op.op) {
          case 'show': if (r) r.visible = true; break;
          case 'hide': if (r) r.visible = false; break;
          case 'set': if (r) { if (op.label !== undefined) r.label = op.label; if (op.badge !== undefined) r.badge = op.badge; if (op.sub !== undefined) r.sub = op.sub; } break;
          case 'state': if (r) r.state = op.value; break;
          case 'note': notes.set(op.id, op); break;
          case 'note-remove': notes.delete(op.id); break;
          default: break;
        }
      }
    }
    return { ents, notes };
  }

  _applyBase(state) {
    this._clearFlows();
    this.flowLayer.innerHTML = '';
    this.svg.innerHTML = '';
    this._clearFocus();
    // entities
    for (const [id, rt] of state.ents) {
      this.rt.set(id, { ...rt });
      this._renderEntity(id, rt);
    }
    // notes: rebuild from the persistent set (instant, no animation)
    this.noteLayer.innerHTML = '';
    this.noteEls.clear();
    for (const [id, op] of state.notes) this._addNote(op, { animate: false });
  }

  _clearFlows() {
    cancelAnimationFrame(this.flowRaf);
    this.flowRaf = 0;
  }

  _clearFocus() {
    for (const { el } of this.els.values()) el.classList.remove('is-focus', 'is-dim');
  }

  _addNote(op, { animate = true } = {}) {
    const old = this.noteEls.get(op.id);
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = `note tone-${op.tone || 'blue'}`;
    el.dataset.note = op.id;
    const b = op.box || [0, 0, 240, 36];
    el.style.left = `${b[0]}px`; el.style.top = `${b[1]}px`; el.style.width = `${b[2]}px`; el.style.height = `${b[3]}px`;
    el.style.setProperty('--tone', TONES[op.tone] || TONES.blue);
    el.innerHTML = `<span class="note-ico">${iconSvg(op.icon || 'bulb')}</span><span class="note-text">${esc(op.text)}</span>`;
    this.noteLayer.append(el);
    this.noteEls.set(op.id, el);
    if (animate) { void el.offsetWidth; requestAnimationFrame(() => el.classList.add('is-visible')); }
    else el.classList.add('is-visible');
  }

  /* ---------- public: go to step i, animating its ops ---------- */
  async gotoStep(i, { instant = false } = {}) {
    const steps = this.visual.steps || [];
    i = Math.max(0, Math.min(steps.length - 1, i));
    const token = ++this.token;
    const base = this._computeState(i);
    this._applyBase(base);
    const step = steps[i];
    if (!step) return;
    // aim the narrow-screen scroll at the left edge of everything that will be visible by the end of this step
    const endEnts = this._computeState(i + 1).ents;
    let minX = Infinity;
    for (const [id, rt] of endEnts) {
      if (!rt.visible) continue;
      const spec = this.entitySpecs.get(id);
      if (spec && spec.box) minX = Math.min(minX, spec.box[0]);
    }
    this.alignMinX = Number.isFinite(minX) ? minX : 0;
    this._alignScroll(instant);
    await this._runOps(step.ops || [], { instant, token });
  }

  async _runOps(ops, { instant, token }) {
    const wait = async (ms) => { if (instant) return; await sleep(ms); if (token !== this.token) throw new Error('__cancel__'); };
    try {
      for (const op of ops) {
        if (token !== this.token) return;
        switch (op.op) {
          case 'show': {
            if (!this.els.has(op.target)) break;
            const rt = this.rt.get(op.target);
            rt.visible = true;
            this._renderEntity(op.target, rt);
            await wait(380);
            break;
          }
          case 'hide': {
            const rt = this.rt.get(op.target);
            if (rt) { rt.visible = false; this._renderEntity(op.target, rt); }
            await wait(300);
            break;
          }
          case 'set': {
            const rt = this.rt.get(op.target);
            if (rt) {
              if (op.label !== undefined) rt.label = op.label;
              if (op.badge !== undefined) rt.badge = op.badge;
              if (op.sub !== undefined) rt.sub = op.sub;
              this._renderEntity(op.target, rt, { pulse: true });
            }
            await wait(260);
            break;
          }
          case 'state': {
            const rt = this.rt.get(op.target);
            if (rt) { rt.state = op.value; this._renderEntity(op.target, rt); }
            await wait(240);
            break;
          }
          case 'focus': {
            const set = new Set(op.targets || []);
            for (const [id, { el }] of this.els) {
              el.classList.toggle('is-focus', set.has(id));
              el.classList.toggle('is-dim', set.size > 0 && !set.has(id));
            }
            await wait(120);
            break;
          }
          case 'note':
            this._addNote(op, { animate: !instant });
            await wait(340);
            break;
          case 'note-remove': {
            const el = this.noteEls.get(op.id);
            if (el) {
              el.classList.remove('is-visible');
              this.noteEls.delete(op.id);
              if (instant) el.remove(); else setTimeout(() => el.remove(), 260);
            }
            await wait(200);
            break;
          }
          case 'flow':
            await this._runFlow(op, { instant, token });
            break;
          default: break;
        }
      }
    } catch (e) {
      if (e && e.message === '__cancel__') return;
      throw e;
    }
  }

  async _runFlow(op, { instant, token }) {
    const fromSpec = this.entitySpecs.get(op.from), toSpec = this.entitySpecs.get(op.to);
    if (!fromSpec || !toSpec) return;
    const fromBox = fromSpec.box, toBox = toSpec.box;
    const via = Array.isArray(op.via) ? op.via : [];
    const firstTarget = via[0] || center(toBox);
    const lastSource = via[via.length - 1] || center(fromBox);
    const start = clipToBox(fromBox, firstTarget);
    const end = clipToBox(toBox, lastSource);
    const curve = makeCurve([start, ...via, end]);
    const blocked = op.result === 'blocked';

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', curve.d);
    path.setAttribute('class', 'flow-path' + (blocked ? ' is-blocked' : ''));
    this.svg.append(path);

    const label = document.createElement('div');
    label.className = 'flow-label' + (blocked ? ' is-blocked' : '');
    label.textContent = op.label || '';
    const la = op.labelAt || [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    label.style.left = `${la[0]}px`; label.style.top = `${la[1]}px`;
    this.flowLayer.append(label);

    const mark = document.createElement('div');
    mark.className = 'flow-mark ' + (blocked ? 'is-blocked' : 'is-ok');
    mark.style.left = `${end[0]}px`; mark.style.top = `${end[1]}px`;
    mark.innerHTML = blocked ? CROSS : CHECK;
    this.flowLayer.append(mark);

    const dot = document.createElement('div');
    dot.className = 'flow-dot' + (blocked ? ' is-blocked' : '');
    this.flowLayer.append(dot);
    const place = (p) => { dot.style.left = `${p[0]}px`; dot.style.top = `${p[1]}px`; };
    place(start);

    if (instant) {
      label.classList.add('is-on');
      mark.classList.add('is-on');
      dot.style.display = 'none';
      return;
    }

    const dur = Math.max(760, Math.min(1150, 520 + curve.length * 1.05));
    requestAnimationFrame(() => {
      label.classList.add('is-on');
      path.style.strokeDasharray = `${Math.ceil(curve.length + 40)}`;
      path.style.strokeDashoffset = `${Math.ceil(curve.length + 40)}`;
      void path.getBoundingClientRect();
      path.style.transition = `stroke-dashoffset ${Math.round(dur * 0.92)}ms cubic-bezier(.3,.1,.3,1)`;
      path.style.strokeDashoffset = '0';
    });
    dot.classList.add('is-on');

    await new Promise((resolve) => {
      const t0 = performance.now() + 150;
      let phase = 'travel';
      let bounceStart = 0;
      const tick = (now) => {
        if (token !== this.token) { resolve(); return; }
        if (phase === 'travel') {
          const raw = clamp01((now - t0) / dur);
          place(curve.at(easeInOut(raw)));
          if (raw >= 1) {
            if (blocked) { phase = 'bounce'; bounceStart = now; mark.classList.add('is-on'); }
            else { mark.classList.add('is-on'); resolve(); return; }
          }
          this.flowRaf = requestAnimationFrame(tick);
        } else {
          const r = clamp01((now - bounceStart) / 280);
          const tt = 1 - 0.1 * easeOut(r);
          place(curve.at(tt));
          dot.style.opacity = String(1 - r * 0.85);
          if (r < 1) this.flowRaf = requestAnimationFrame(tick);
          else resolve();
        }
      };
      this.flowRaf = requestAnimationFrame(tick);
    });
  }
}
