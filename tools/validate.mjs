/*
 * validate.mjs — the gates of the Bluewire pipeline.
 *
 * Reads the three separate artifacts in pipeline/ (in order):
 *   01-concept.json  what is the ONE idea, the mental model, prerequisites, misconception
 *   02-visual.json   scene + step-by-step STATE CHANGES (the source of truth for the renderer)
 *   03-copy.json     learner wording, written against the visual steps by id
 *
 * Then checks each artifact and the seams between them, and writes
 * pipeline/validation-report.json (+ .md) used by the "How this was built" panel.
 *
 *   node tools/validate.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'pipeline');
const read = (f) => JSON.parse(fs.readFileSync(path.join(P, f), 'utf8'));
const concept = read('01-concept.json');
const visual = read('02-visual.json');
const copy = read('03-copy.json');

const checks = [];
let currentGroup = 'General';
const group = (g) => { currentGroup = g; };
function check(name, pass, detail = '') {
  checks.push({ group: currentGroup, name, pass: !!pass, detail: String(detail) });
}
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0;
const stripMd = (s) => String(s || '').replace(/[`*_]/g, '');
const TONES = new Set(['blue', 'teal', 'violet', 'amber', 'rose', 'green', 'slate']);
const KINDS = new Set(['container', 'card', 'actor']);
const STATES = new Set(['active', 'good', 'warn', 'bad', 'off', 'normal']);
const IP_RE = /\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g;

/* ============================================================
 * 1 · Concept brief
 * ============================================================ */
group('1 · Concept brief');
check('schema is bluewire-concept/1', concept.schema === 'bluewire-concept/1', concept.schema);
check('has a title and module', nonEmpty(concept.title) && nonEmpty(concept.module));
check('singleIdea is one short sentence (≤ 30 words)', nonEmpty(concept.singleIdea) && words(concept.singleIdea) <= 30, `${words(concept.singleIdea)} words`);
check('mentalModel has a statement and a mapping of ≥ 2 pairs', nonEmpty(concept.mentalModel?.statement) && (concept.mentalModel?.mapping || []).length >= 2 && concept.mentalModel.mapping.every((m) => nonEmpty(m.everyday) && nonEmpty(m.azure)));
check('buildsOn lists at least one prerequisite', (concept.buildsOn || []).length >= 1 && concept.buildsOn.every((b) => nonEmpty(b.label)));
check('unlocks lists at least one follow-up concept (connections)', (concept.unlocks || []).length >= 1 && concept.unlocks.every((b) => nonEmpty(b.label)));
check('misconception is stated', nonEmpty(concept.misconception));
check('glossary defines at least 2 terms', (concept.glossary || []).length >= 2 && concept.glossary.every((g) => nonEmpty(g.term) && nonEmpty(g.meaning)));

/* ============================================================
 * 2 · Visual script (source of truth for the renderer)
 * ============================================================ */
group('2 · Visual script');
const W = visual.canvas?.w, H = visual.canvas?.h;
check('schema is bluewire-visual/3', visual.schema === 'bluewire-visual/3', visual.schema);
check('canvas is a valid size', W >= 640 && H >= 360, `${W}×${H}`);
const ents = visual.entities || [];
const byId = new Map();
check('entity ids are unique', ents.every((e) => { if (byId.has(e.id)) return false; byId.set(e.id, e); return nonEmpty(e.id); }));
const boxOk = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] >= 0 && b[1] >= 0 && b[2] > 0 && b[3] > 0 && b[0] + b[2] <= W && b[1] + b[3] <= H;
check('every entity has kind, tone, label and box inside the canvas', ents.every((e) => KINDS.has(e.kind) && TONES.has(e.tone) && nonEmpty(e.label) && boxOk(e.box)));
check('every container is named with a label + a badge where useful', ents.filter((e) => e.kind === 'container').every((e) => nonEmpty(e.label) && (e.badge === undefined || nonEmpty(e.badge))));
check('entity icons resolve (icon is a non-empty string)', ents.every((e) => e.icon === undefined || /^[a-z0-9_]+$/.test(e.icon)));
// children sit inside their parent; containers never overlap each other
const inside = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[0] + a[2] <= b[0] + b[2] && a[1] + a[3] <= b[1] + b[3];
let childrenOk = true, childMiss = '';
for (const e of ents) {
  if (!e.parent) continue;
  const par = byId.get(e.parent);
  if (!par) { childrenOk = false; childMiss = `${e.id}: parent ${e.parent} missing`; break; }
  if (!inside(e.box, par.box)) { childrenOk = false; childMiss = `${e.id} is not inside ${e.parent}`; break; }
}
check('every child entity sits inside its parent container', childrenOk, childMiss);
let overlapOk = true, overlapMsg = '';
const containers = ents.filter((e) => e.kind === 'container');
for (let i = 0; i < containers.length; i++) for (let j = i + 1; j < containers.length; j++) {
  const a = containers[i], b = containers[j];
  if (byId.get(a.id)?.parent === b.id || byId.get(b.id)?.parent === a.id) continue;
  const [ax, ay, aw, ah] = a.box, [bx, by, bw, bh] = b.box;
  const hit = ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  if (hit) { overlapOk = false; overlapMsg = `${a.id} overlaps ${b.id}`; }
}
check('root containers do not overlap', overlapOk, overlapMsg);

// replay the ops: every step must change the visible scene
const steps = visual.steps || [];
check('has at least 3 steps', steps.length >= 3, `${steps.length} steps`);
const noteIds = new Set();
const flowIds = new Set();
const visible = new Map(ents.map((e) => [e.id, !e.hidden]));
const stateOf = new Map(ents.map((e) => [e.id, 'normal']));
const labels = new Map(ents.map((e) => [e.id, e.label || '']));
const notesLive = new Set();
const errs = [];
const stepInfo = [];
for (const st of steps) {
  const before = JSON.stringify({ v: [...visible.values()], s: [...stateOf.values()], l: [...labels.values()], n: [...notesLive].sort(), f: '' });
  let visualOps = 0;
  const flowCount = (st.ops || []).filter((o) => o.op === 'flow').length;
  const flowsSig = (st.ops || []).filter((o) => o.op === 'flow').map((o) => `${o.id}:${o.from}>${o.to}:${o.result}`).join(',');
  (st.ops || []).forEach((o, k) => {
    const at = `${st.id}.ops[${k}] (${o.op})`;
    const T = () => byId.get(o.target);
    switch (o.op) {
      case 'show':
        if (!T()) errs.push(`${at}: unknown target ${o.target}`);
        else if (visible.get(o.target)) errs.push(`${at}: ${o.target} is already visible`);
        visible.set(o.target, true); visualOps++; break;
      case 'hide':
        if (!T()) errs.push(`${at}: unknown target ${o.target}`);
        else if (!visible.get(o.target)) errs.push(`${at}: ${o.target} is already hidden`);
        visible.set(o.target, false); visualOps++; break;
      case 'set':
        if (!T()) errs.push(`${at}: unknown target ${o.target}`);
        if (!nonEmpty(o.label) && !nonEmpty(o.badge) && !nonEmpty(o.sub)) errs.push(`${at}: set needs label, badge or sub`);
        if (nonEmpty(o.label)) labels.set(o.target, o.label);
        visualOps++; break;
      case 'state':
        if (!T()) errs.push(`${at}: unknown target ${o.target}`);
        if (!STATES.has(o.value)) errs.push(`${at}: bad state ${o.value}`);
        stateOf.set(o.target, o.value); visualOps++; break;
      case 'note':
        if (!nonEmpty(o.id)) errs.push(`${at}: note needs an id`);
        if (!nonEmpty(o.text)) errs.push(`${at}: note needs text`);
        if (noteIds.has(o.id)) errs.push(`${at}: duplicate note id ${o.id}`);
        if (!boxOk(o.box)) errs.push(`${at}: note box is outside the canvas`);
        if (o.tone && !TONES.has(o.tone)) errs.push(`${at}: bad tone ${o.tone}`);
        noteIds.add(o.id); notesLive.add(o.id); visualOps++; break;
      case 'note-remove':
        if (!notesLive.has(o.id)) errs.push(`${at}: note ${o.id} is not showing`);
        notesLive.delete(o.id); visualOps++; break;
      case 'focus':
        if (!Array.isArray(o.targets) || !o.targets.length) errs.push(`${at}: focus needs targets`);
        (o.targets || []).forEach((t) => { if (!byId.has(t)) errs.push(`${at}: unknown focus target ${t}`); });
        break; // focus is a spotlight, not a state change
      case 'flow': {
        if (!nonEmpty(o.id)) errs.push(`${at}: flow needs an id`);
        if (flowIds.has(`${st.id}:${o.id}`)) errs.push(`${at}: duplicate flow id ${o.id}`);
        flowIds.add(`${st.id}:${o.id}`);
        if (!byId.has(o.from) || !byId.has(o.to)) errs.push(`${at}: flow from/to missing (${o.from} → ${o.to})`);
        if (o.from === o.to) errs.push(`${at}: flow from and to are the same`);
        if (!Array.isArray(o.labelAt) || o.labelAt.length !== 2 || !o.labelAt.every(Number.isFinite)) errs.push(`${at}: flow needs labelAt [x,y]`);
        else if (o.labelAt[0] < 0 || o.labelAt[0] > W || o.labelAt[1] < 0 || o.labelAt[1] > H) errs.push(`${at}: flow labelAt outside the canvas`);
        if (!nonEmpty(o.label)) errs.push(`${at}: flow needs a label`);
        if (!['ok', 'blocked'].includes(o.result)) errs.push(`${at}: flow result must be ok or blocked`);
        (o.via || []).forEach((pt) => { if (!Array.isArray(pt) || pt.length !== 2 || pt[0] < 0 || pt[0] > W || pt[1] < 0 || pt[1] > H) errs.push(`${at}: via point outside the canvas`); });
        visualOps++; break;
      }
      default: errs.push(`${at}: unknown op`);
    }
  });
  const after = JSON.stringify({ v: [...visible.values()], s: [...stateOf.values()], l: [...labels.values()], n: [...notesLive].sort(), f: flowsSig });
  if (!visualOps) errs.push(`${st.id}: beat has no visible state change (only spotlight/empty)`);
  if (before === after && visualOps) errs.push(`${st.id}: beat changes nothing in the scene`);
  stepInfo.push({ id: st.id, ops: (st.ops || []).length, flows: flowCount, visible: [...visible.entries()].filter(([, v]) => v).map(([k]) => k), notes: [...notesLive] });
}
check('every step has only valid, resolvable ops', errs.length === 0, errs.slice(0, 4).join(' | '));
check('every step changes the visible state (no spotlight-only beats)', !errs.some((e) => /no visible state change|changes nothing/.test(e)));
check('the scene grows over the lesson (hidden entities get shown)', stepInfo.some((s) => s.ops > 0) && stepInfo[0].visible.length < visible.size, `${stepInfo[0].visible.length} visible after step 1 → ${visible.size} at the end`);
check('at least one flow is animated with an explicit result', flowIds.size >= 1, `${flowIds.size} flows`);

/* ============================================================
 * 3 · Learner copy (written against the visual steps)
 * ============================================================ */
group('3 · Learner copy');
check('schema is bluewire-copy/1', copy.schema === 'bluewire-copy/1', copy.schema);
check('oneSentence is short (≤ 26 words)', nonEmpty(copy.oneSentence) && words(copy.oneSentence) <= 26, `${words(copy.oneSentence)} words`);
check('has one copy step per visual step, same ids, same order', (copy.steps || []).length === steps.length && copy.steps.every((s, i) => s.id === steps[i].id));
const stepLenOk = (copy.steps || []).every((s) => nonEmpty(s.title) && words(s.title) <= 7 && nonEmpty(s.text) && words(s.text) >= 12 && words(s.text) <= 46);
check('each step has a short title (≤ 7 words) and 12–46 words of text', stepLenOk, (copy.steps || []).map((s) => `${s.id}:${words(s.text)}w`).join(' '));
check('remembers 2–4 short takeaways', (copy.remember || []).length >= 2 && copy.remember.length <= 4 && copy.remember.every((r) => words(r) <= 22), `${(copy.remember || []).length} bullets`);
const qc = copy.quickCheck || {};
check('quick check has a question, 4 options, a valid answer and an explanation', nonEmpty(qc.question) && (qc.options || []).length === 4 && qc.options.every(nonEmpty) && Number.isInteger(qc.answer) && qc.answer >= 0 && qc.answer < 4 && nonEmpty(qc.why));
const dp = copy.deeper || {};
check('"Go deeper" holds analogy, why, mistake and numbers', ['analogy', 'why', 'mistake', 'numbers'].every((k) => nonEmpty(dp[k]) && words(dp[k]) >= 12));

/* ============================================================
 * 4 · Seams — do the artifacts actually agree?
 * ============================================================ */
group('4 · Seams between artifacts');
// 4a. every visual step targets entities that the copy for that step names
const langs = [];
for (const st of steps) {
  const cs = copy.steps.find((c) => c.id === st.id) || { text: '' };
  const text = stripMd(cs.text).toLowerCase();
  const targets = new Set();
  for (const o of st.ops || []) {
    if (['show', 'hide', 'state', 'set'].includes(o.op) && o.target) targets.add(o.target);
    if (o.op === 'flow') { targets.add(o.from); targets.add(o.to); }
  }
  for (const id of targets) {
    const e = byId.get(id);
    if (!e) continue;
    const lab = String(e.label || '').toLowerCase();
    if (lab && !text.includes(lab)) langs.push(`${st.id}: copy never names "${e.label}" (${id})`);
  }
}
check('copy names every entity a step shows or moves traffic through', langs.length === 0, langs.slice(0, 4).join(' | '));

// 4b. every address / CIDR the copy mentions is visible somewhere in the scene
const visualText = [
  ...ents.map((e) => `${e.label || ''} ${e.badge || ''} ${e.sub || ''}`),
  ...steps.flatMap((s) => (s.ops || []).flatMap((o) => [o.text || '', o.label || '', o.resultText || ''])),
].join(' ').toLowerCase();
const missingIps = [];
for (const cs of copy.steps || []) {
  for (const tok of stripMd(cs.text).match(IP_RE) || []) if (!visualText.includes(tok.toLowerCase())) missingIps.push(`${cs.id}: ${tok}`);
}
check('every IP / CIDR mentioned in a caption is visible on the scene', missingIps.length === 0, missingIps.slice(0, 4).join(' | '));

// 4c. single idea: the oneSentence words that matter should not introduce unrelated jargon
const jargon = ['kubernetes', 'terraform', 'oauth', 'devops', 'sentinel', 'cosmos'];
check('oneSentence introduces no unrelated jargon', !jargon.some((j) => String(copy.oneSentence).toLowerCase().includes(j)));

// 4d. learner-facing flow limits (what the screen can show comfortably)
check('on-screen text stays readable (labels ≤ 30 chars, badges ≤ 18, flow labels ≤ 18)', ents.every((e) => (e.label || '').length <= 30 && (e.badge || '').length <= 18) && steps.every((s) => (s.ops || []).filter((o) => o.op === 'flow').every((o) => (o.label || '').length <= 18)));

/* ---------- report ---------- */
const passed = checks.filter((c) => c.pass).length;
const failed = checks.length - passed;
const report = { generatedAt: new Date().toISOString(), total: checks.length, passed, failed, ok: failed === 0, checks, steps: stepInfo };
fs.writeFileSync(path.join(P, 'validation-report.json'), JSON.stringify(report, null, 2) + '\n');
const md = [`# Validation report — ${concept.title}`, '', `**${passed} / ${checks.length} checks passed**${failed ? ` · ${failed} FAILED` : ''}`, '', ...checks.map((c) => `- ${c.pass ? '✅' : '❌'} **[${c.group}]** ${c.name}${c.detail ? ` — \`${c.detail}\`` : ''}`), ''].join('\n');
fs.writeFileSync(path.join(P, 'validation-report.md'), md);

let lastGroup = '';
for (const c of checks) {
  if (c.group !== lastGroup) { lastGroup = c.group; console.log(`\n${c.group}`); }
  console.log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? '  — ' + c.detail : ''}`);
}
console.log(`\n${passed}/${checks.length} checks passed${failed ? ` · ${failed} FAILED` : ''}`);
process.exit(failed ? 1 : 0);
