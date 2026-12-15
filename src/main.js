/*
 * Bluewire pilot — one lesson built with the three-artifact pipeline:
 *   01-concept.json  (what is the ONE idea, the mental model, the connections, the misconception)
 *   02-visual.json   (the scene + state-changing ops per step — the renderer's only input)
 *   03-copy.json     (learner wording, written against the visual steps and checked by tools/validate.mjs)
 */
import concept from '../pipeline/01-concept.json';
import visual from '../pipeline/02-visual.json';
import copy from '../pipeline/03-copy.json';
import report from '../pipeline/validation-report.json';
import { SceneView } from './scene.js';
import { iconSvg } from './icons.js';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/fraunces/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './styles.css';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function md(s) {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return t;
}

const steps = visual.steps.map((s, i) => ({ id: s.id, ...(copy.steps[i] || { title: '', text: '' }) }));
const state = { step: 0, quiz: null, deeper: false, overlay: null, moving: false };
let scene = null;

/* ---------- markup ---------- */
function connectStrip() {
  const pills = (arr) => (arr || []).map((x) => `<span class="cn-pill" title="${esc(x.note || '')}">${esc(x.label)}</span>`).join('');
  return `<div class="cn-seg"><span class="cn-k">Builds on</span>${pills(concept.buildsOn)}</div>
    <span class="cn-arrow" aria-hidden="true">→</span>
    <div class="cn-seg"><span class="cn-k">This lesson</span><span class="cn-pill is-on">${esc(concept.shortTitle || concept.title)}</span></div>
    <span class="cn-arrow" aria-hidden="true">→</span>
    <div class="cn-seg"><span class="cn-k">Unlocks</span>${pills(concept.unlocks)}</div>`;
}

function quizHTML() {
  const L = ['A', 'B', 'C', 'D'];
  return `<section class="card qcard" id="qcard" aria-label="Quick check">
    <div class="card-kicker"><span>Quick check</span><i>One question - no pressure</i></div>
    <h3>${md(copy.quickCheck.question)}</h3>
    <div class="qopts">${copy.quickCheck.options.map((o, i) => `<button type="button" class="qopt" data-q="${i}"><span class="qk">${L[i]}</span><span class="qt">${md(o)}</span></button>`).join('')}</div>
    <div class="qwhy" id="qwhy" hidden></div>
  </section>`;
}

function deeperHTML() {
  const d = copy.deeper;
  const blocks = [['Everyday analogy', d.analogy], ['Why it matters', d.why], ['Common mistake', d.mistake], ['A closer look at the numbers', d.numbers]];
  return `<section class="card deeper" id="deeper">
    <button type="button" class="deeper-head" id="btnDeeper" aria-expanded="false" aria-controls="deeperBody">
      <span class="dh-left"><span class="card-kicker"><span>Go deeper</span></span><b>Analogy, why it matters, common mistake, and the numbers</b></span>
      <span class="dh-chev">${iconSvg('chevron')}</span>
    </button>
    <div class="deeper-body" id="deeperBody" hidden>
      <div class="dg-grid">
        ${blocks.map(([h, t]) => `<div class="dg-cell"><h4>${esc(h)}</h4><p>${md(t)}</p></div>`).join('')}
      </div>
      <div class="glossary"><span class="gl-k">Words used here</span>${(concept.glossary || []).map((g) => `<span class="gl-item"><b>${esc(g.term)}</b> ${esc(g.meaning)}</span>`).join('')}</div>
    </div>
  </section>`;
}

function shellHTML() {
  return `
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark">${iconSvg('spark')}</span>
      <span class="brand-name">Bluewire</span>
      <span class="brand-tag">Azure, explained simply</span>
    </div>
    <span class="pilot-pill">Pilot lesson</span>
    <div class="top-right">
      <button type="button" class="ghost-btn" id="btnPipeline">${iconSvg('layers')}<span>How this lesson was built</span></button>
    </div>
  </header>
  <main class="page">
    <nav class="connect" aria-label="Where this lesson fits">${connectStrip()}</nav>
    <header class="head">
      <div class="kicker">${esc(concept.module)} <i>·</i> One idea, built step by step</div>
      <h1>${esc(copy.title)}</h1>
      <p class="lead"><span class="lead-ico">${iconSvg('bulb')}</span><span><span class="lead-k">In one sentence</span>${md(copy.oneSentence)}</span></p>
    </header>

    <section class="player" id="player" aria-label="Step-by-step picture">
      <div class="scene-mount" id="sceneMount"></div>
      <div class="tray">
        <div class="tray-top">
          <span class="step-no" id="stepNo">Step 1</span>
          <div class="tray-dots" id="stepDots" role="tablist" aria-label="Steps"></div>
          <button type="button" class="replay-btn" id="btnReplay" title="Replay this step (R)">${iconSvg('replay')}<span>Replay step</span></button>
        </div>
        <div class="tray-main">
          <div class="tray-copy" id="trayCopy" aria-live="polite">
            <h2 id="stepTitle"></h2>
            <p id="stepText"></p>
          </div>
          <div class="tray-nav">
            <button type="button" class="btn ghost" id="btnBack">${iconSvg('arrowLeft')}<span>Back</span></button>
            <button type="button" class="btn primary" id="btnNext"><span>Next</span>${iconSvg('arrowRight')}</button>
          </div>
        </div>
      </div>
    </section>

    <div class="below">
      <section class="card remember" aria-label="Remember">
        <div class="card-kicker"><span>Remember</span></div>
        <ul>${copy.remember.map((r) => `<li><span class="ck">${iconSvg('check')}</span><span>${md(r)}</span></li>`).join('')}</ul>
      </section>
      ${quizHTML()}
    </div>

    ${deeperHTML()}
    <footer class="foot-note">
      <span>Three separate artifacts made this page: a concept brief, a visual script, and learner copy. The picture reads only the visual script.</span>
      <button type="button" class="link-btn" id="btnPipeline2">See how it was built</button>
    </footer>
  </main>
  <div class="overlay" id="overlay" hidden></div>`;
}

/* ---------- step player ---------- */
function renderTray() {
  const n = steps.length, i = state.step, s = steps[i];
  $('#stepNo').textContent = `Step ${i + 1} of ${n}`;
  $('#stepDots').innerHTML = steps.map((_, k) => `<button type="button" class="st-dot${k === i ? ' is-on' : ''}${k < i ? ' is-past' : ''}" data-goto="${k}" aria-label="Step ${k + 1}"></button>`).join('');
  $('#stepTitle').textContent = s.title;
  $('#stepText').innerHTML = md(s.text);
  const tc = $('#trayCopy');
  tc.classList.remove('swap'); void tc.offsetWidth; tc.classList.add('swap');
  $('#btnBack').disabled = i === 0;
  const last = i === n - 1;
  const nextBtn = $('#btnNext');
  nextBtn.innerHTML = last ? `<span>Watch again</span>${iconSvg('replay')}` : `<span>Next</span>${iconSvg('arrowRight')}`;
  nextBtn.classList.toggle('is-last', last);
}

function go(i, { instant = false } = {}) {
  const n = steps.length;
  i = Math.max(0, Math.min(n - 1, i));
  state.step = i;
  renderTray();
  if (scene) scene.gotoStep(i, { instant });
}

function next() {
  if (state.step < steps.length - 1) go(state.step + 1);
  else go(0);
}
function back() { if (state.step > 0) go(state.step - 1); }
function replay() { go(state.step); }

/* ---------- quiz ---------- */
function bindQuiz() {
  $('#qcard').addEventListener('click', (e) => {
    const b = e.target.closest('.qopt');
    if (!b || state.quiz != null) return;
    const i = Number(b.dataset.q), q = copy.quickCheck, ok = i === q.answer;
    state.quiz = i;
    $$('#qcard .qopt').forEach((el, k) => {
      el.disabled = true;
      if (k === q.answer) el.classList.add('is-right');
      if (k === i && !ok) el.classList.add('is-wrong');
    });
    const why = $('#qwhy');
    why.hidden = false;
    why.className = 'qwhy ' + (ok ? 'is-ok' : 'is-no');
    const L = ['A', 'B', 'C', 'D'];
    why.innerHTML = `<b>${ok ? 'Correct.' : 'Not quite.'}</b> ${md(q.why)}${ok ? '' : ` The right answer is <b>${L[q.answer]}) ${md(q.options[q.answer])}</b>.`}`;
  });
}

/* ---------- go deeper ---------- */
function toggleDeeper(force) {
  state.deeper = force != null ? force : !state.deeper;
  const body = $('#deeperBody'), btn = $('#btnDeeper'), card = $('#deeper');
  body.hidden = !state.deeper;
  btn.setAttribute('aria-expanded', String(state.deeper));
  card.classList.toggle('is-open', state.deeper);
}

/* ---------- "How this lesson was built" overlay ---------- */
const TABS = [
  { id: 'concept', label: '1 · Concept brief', render: () => `<p class="ov-lead">Written first, without any UI wording or coordinates. It fixes the <b>one idea</b>, the mental model, what the lesson builds on, what it unlocks, and the misconception to correct.</p><pre class="ov-pre">${esc(JSON.stringify(concept, null, 2))}</pre>` },
  { id: 'visual', label: '2 · Visual script', render: () => `<p class="ov-lead">The renderer's only input. Every step is a list of <b>state-changing ops</b> (show, hide, set, state, note, flow) on positioned entities, with exact labels and boxes — no prose. The validator rejects a step that does not visibly change the scene.</p><pre class="ov-pre">${esc(JSON.stringify(visual, null, 2))}</pre>` },
  { id: 'copy', label: '3 · Learner copy', render: () => `<p class="ov-lead">Written against the visual steps by id. Every entity a step shows or moves traffic through must be named in that step's text, and every IP or CIDR in a caption must be visible on the scene — both are enforced by <code>tools/validate.mjs</code>.</p><pre class="ov-pre">${esc(JSON.stringify(copy, null, 2))}</pre>` },
  { id: 'gates', label: `✓ Gates · ${report.passed}/${report.total}`, render: () => {
      const groups = [];
      for (const c of report.checks) { let g = groups.find((x) => x.name === c.group); if (!g) { g = { name: c.group, items: [] }; groups.push(g); } g.items.push(c); }
      return `<p class="ov-lead"><b>${report.passed} of ${report.total} gates pass.</b> They check each artifact and the seams between them: copy steps match visual step ids, copy names every entity a step changes, every address in the captions is on the scene, and no beat is spotlight-only.</p>
        ${groups.map((g) => `<div class="gate-grp">${esc(g.name)}</div>${g.items.map((c) => `<div class="gate${c.pass ? '' : ' is-fail'}"><span class="g-ic">${iconSvg(c.pass ? 'checkCircle' : 'warning')}</span><span><b>${esc(c.name)}</b>${c.detail ? `<i>${esc(c.detail)}</i>` : ''}</span></div>`).join('')}`).join('')}`;
    } },
];

function openOverlay(tab = 'concept') {
  state.overlay = tab;
  const ov = $('#overlay');
  ov.hidden = false;
  document.body.classList.add('ov-open');
  renderOverlay();
}
function closeOverlay() {
  state.overlay = null;
  const ov = $('#overlay');
  ov.hidden = true;
  document.body.classList.remove('ov-open');
}
function renderOverlay() {
  const tab = TABS.find((t) => t.id === state.overlay) || TABS[0];
  const ov = $('#overlay');
  ov.innerHTML = `<div class="ov-backdrop" data-ov-close></div>
    <div class="ov-card" role="dialog" aria-modal="true" aria-label="How this lesson was built">
      <div class="ov-head">
        <div class="ov-flow" aria-hidden="true">
          <span class="ov-step"><i>1</i>Concept brief</span><em>→</em>
          <span class="ov-step"><i>2</i>Visual script</span><em>→</em>
          <span class="ov-step"><i>3</i>Learner copy</span><em>→</em>
          <span class="ov-step last"><i>4</i>Renderer + gates</span>
        </div>
        <button type="button" class="ov-close" data-ov-close aria-label="Close">${iconSvg('close')}</button>
      </div>
      <div class="ov-tabs" role="tablist">${TABS.map((t) => `<button type="button" class="ov-tab${t.id === tab.id ? ' is-on' : ''}" data-ov-tab="${t.id}" role="tab" aria-selected="${t.id === tab.id}">${esc(t.label)}</button>`).join('')}</div>
      <div class="ov-body">${tab.render()}</div>
    </div>`;
}

/* ---------- global binding ---------- */
function bind() {
  $('#btnBack').addEventListener('click', back);
  $('#btnNext').addEventListener('click', next);
  $('#btnReplay').addEventListener('click', replay);
  $('#stepDots').addEventListener('click', (e) => { const b = e.target.closest('[data-goto]'); if (b) go(Number(b.dataset.goto)); });
  $('#btnDeeper').addEventListener('click', () => toggleDeeper());
  $('#btnPipeline').addEventListener('click', () => openOverlay('concept'));
  $('#btnPipeline2').addEventListener('click', () => openOverlay('visual'));
  bindQuiz();

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-ov-close]')) { closeOverlay(); return; }
    const ot = e.target.closest('[data-ov-tab]');
    if (ot) { state.overlay = ot.dataset.ovTab; renderOverlay(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (state.overlay) closeOverlay(); return; }
    if (state.overlay) return;
    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    else if (e.key.toLowerCase() === 'r') { replay(); }
  });
}

/* ---------- boot ---------- */
function boot() {
  $('#app').innerHTML = shellHTML();
  bind();
  scene = new SceneView($('#sceneMount'), visual);
  renderTray();
  requestAnimationFrame(() => { requestAnimationFrame(() => go(0)); });
}

boot();

/* exposed for verification */
window.__pilot = {
  state,
  visual, copy, concept, report,
  go, next, back, replay,
  scene: () => scene,
};
