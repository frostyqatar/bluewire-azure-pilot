/*
 * audit.mjs — behavioral audit of the pilot page (real browser, real clicks).
 *   node tools/audit.mjs            (needs `npm run preview` running on :4230, or set BASE)
 * Gates: validator (tools/validate.mjs) · audit: the lesson actually asks the learner to produce the idea.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('D:/Development/network_roadmap/tools/verify.mjs');
const { chromium } = require('D:/Development/adhd/node_modules/playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE || 'http://localhost:4230/';
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail: String(detail) }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const browser = await chromium.launch();
const errs = [];
const watches = (p, tag) => {
  p.on('pageerror', (e) => errs.push(`${tag} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(`${tag} console: ${m.text()}`); });
  p.on('requestfailed', (r) => errs.push(`${tag} reqfail: ${r.url()}`));
  p.on('response', (r) => { if (r.status() >= 400) errs.push(`${tag} http ${r.status()}: ${r.url()}`); });
};
const wait = (p, ms) => p.waitForTimeout(ms);

/* ---------------- desktop ---------------- */
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
watches(p, 'desktop');
await p.goto(BASE, { waitUntil: 'networkidle' });
await p.waitForFunction(() => !!window.__pilot);
await wait(p, 1500);

const shell = await p.evaluate(() => ({
  title: document.title,
  h1: document.querySelector('h1')?.textContent.trim(),
  lead: document.querySelector('.lead')?.textContent || '',
  connect: [...document.querySelectorAll('.cn-seg')].map((s) => s.querySelectorAll('.cn-pill').length),
  entCount: document.querySelectorAll('.ent').length,
  stepDots: document.querySelectorAll('.st-dot').length,
  deepHidden: document.querySelector('#deeperBody')?.hidden,
  overflowX: document.documentElement.scrollWidth - window.innerWidth,
}));
ok('page loads with no horizontal overflow', shell.overflowX <= 1, `${shell.overflowX}px`);
ok('title + h1 + one-sentence are present', shell.h1 === 'Virtual networks (VNets) and subnetting' && /In one sentence/i.test(shell.lead) && /private network inside Azure/.test(shell.lead));
ok('connections strip shows builds on / this / unlocks (each with ≥1 pill)', shell.connect.length === 3 && shell.connect.every((n) => n >= 1), JSON.stringify(shell.connect));
ok('scene has 6 entities and 5 step dots', shell.entCount === 6 && shell.stepDots === 5, `${shell.entCount} entities, ${shell.stepDots} dots`);
ok('"Go deeper" starts collapsed', shell.deepHidden === true);

const visIds = () => p.evaluate(() => [...document.querySelectorAll('.ent.is-visible')].map((e) => e.dataset.id).sort());
const expectedAt = (p, upto) => p.evaluate((u) => {
  const v = window.__pilot.visual;
  const vis = new Map(v.entities.map((e) => [e.id, !e.hidden]));
  for (let k = 0; k < u; k++) for (const op of v.steps[k].ops) {
    if (op.op === 'show') vis.set(op.target, true);
    if (op.op === 'hide') vis.set(op.target, false);
  }
  return [...vis].filter(([, on]) => on).map(([id]) => id).sort();
}, upto);

const exp0 = await expectedAt(p, 1);
const got0 = await visIds();
ok('step 1: the scene starts almost empty (only the VNet is drawn)', JSON.stringify(got0) === JSON.stringify(exp0) && got0.length === 1, `visible: ${got0.join(', ')}`);
const tray0 = await p.evaluate(() => ({ title: document.querySelector('#stepTitle').textContent, text: document.querySelector('#stepText').textContent, stepNo: document.querySelector('#stepNo').textContent, backDisabled: document.querySelector('#btnBack').disabled }));
ok('step 1 caption is shown with a short title and the Back button disabled', tray0.title === 'You draw the fence' && tray0.text.length > 60 && tray0.stepNo === 'Step 1 of 5' && tray0.backDisabled, tray0.title);

const stepReport = [];
for (let i = 1; i < 5; i++) {
  const before = await visIds();
  const beforeFlows = await p.evaluate(() => document.querySelectorAll('.flow-label').length);
  await p.click('#btnNext');
  await wait(p, 1900);
  const exp = await expectedAt(p, i + 1);
  const got = await visIds();
  const info = await p.evaluate(() => ({
    step: window.__pilot.state.step,
    stepNo: document.querySelector('#stepNo').textContent,
    title: document.querySelector('#stepTitle').textContent,
    text: document.querySelector('#stepText').textContent,
    flowLabels: [...document.querySelectorAll('.flow-label')].map((e) => ({ t: e.textContent, cls: e.className })),
    flowMarks: [...document.querySelectorAll('.flow-mark')].map((e) => e.className),
    paths: document.querySelectorAll('.flow-path').length,
  }));
  const copyStep = await p.evaluate((k) => window.__pilot.copy.steps[k], i);
  const changed = JSON.stringify(before) !== JSON.stringify(got) || info.paths > beforeFlows;
  ok(`step ${i + 1}: Next advances the caption, changes the scene, and entities match the visual script`,
    info.step === i && info.title === copyStep.title && info.text === copyStep.text.replace(/[`*]/g, '') && JSON.stringify(got) === JSON.stringify(exp) && changed,
    `${before.length} → ${got.length} visible · "${info.title}" · +${[...got.filter((x) => !before.includes(x)), ...(info.paths > beforeFlows ? ['flow'] : [])].join(',+') || 'none'}`);
  if (i === 1) ok('step 2: two subnets appear (both visible before any machine)', JSON.stringify(got) === JSON.stringify(['db', 'vnet', 'web']), got.join(', '));
  if (i === 2) ok('step 3: both machines appear inside their subnets', ['orders', 'webvm'].every((x) => got.includes(x)), got.join(', '));
  if (i === 3) ok('step 4: a successful SQL flow is animated web-vm → orders-db with a tick', info.paths === 1 && info.flowLabels.length === 1 && info.flowLabels[0].t === 'SQL 1433' && !/is-blocked/.test(info.flowLabels[0].cls) && info.flowMarks.length === 1 && /is-ok/.test(info.flowMarks[0]), info.flowLabels[0]?.t);
  if (i === 4) ok('step 5: Internet appears and its flow is blocked at the VNet edge (cross)', got.includes('internet') && info.paths === 1 && info.flowLabels.length === 1 && /is-blocked/.test(info.flowLabels[0].cls) && /is-blocked/.test(info.flowMarks[0]), info.flowLabels[0]?.t);
  const nav = await p.evaluate(() => ({ next: document.querySelector('#btnNext').textContent.trim(), disabled: document.querySelector('#btnBack').disabled }));
  if (i === 4) ok('last step shows "Watch again"; clicking it replays from step 1', /Watch again/.test(nav.next) && !nav.disabled);
  stepReport.push({ i: i + 1, title: info.title, visible: got, flows: info.flowLabels.map((f) => f.t), newEntities: got.filter((x) => !before.includes(x)) });
}
await p.click('#btnNext'); await wait(p, 1500);
const afterRestart = await p.evaluate(() => ({ step: window.__pilot.state.step, flowEls: document.querySelectorAll('.flow-label').length, title: document.querySelector('#stepTitle').textContent }));
const restartVis = await visIds();
ok('"Watch again" restarts the lesson cleanly (step 1, flows cleared, 1 visible entity)', afterRestart.step === 0 && afterRestart.flowEls === 0 && afterRestart.title === 'You draw the fence' && restartVis.length === 1, `visible ${restartVis.join(',')}`);

// step dots + keyboard
await p.click('.st-dot[data-goto="3"]'); await wait(p, 1700);
const viaDot = await p.evaluate(() => ({ step: window.__pilot.state.step, labels: document.querySelectorAll('.flow-label').length, visible: document.querySelectorAll('.ent.is-visible').length }));
ok('clicking dot 4 jumps straight to step 4 with its flow already drawn', viaDot.step === 3 && viaDot.labels === 1 && viaDot.visible === 5, JSON.stringify(viaDot));
await p.keyboard.press('ArrowLeft'); await wait(p, 900);
const afterLeft = await p.evaluate(() => ({ step: window.__pilot.state.step, flowEls: document.querySelectorAll('.flow-label').length }));
ok('keyboard ← goes back a step and clears the later flow', afterLeft.step === 2 && afterLeft.flowEls === 0, JSON.stringify(afterLeft));
await p.keyboard.press('ArrowRight'); await wait(p, 1800);
const afterRight = await p.evaluate(() => ({ step: window.__pilot.state.step, flowEls: document.querySelectorAll('.flow-label').length }));
ok('keyboard → goes forward a step and replays its flow', afterRight.step === 3 && afterRight.flowEls === 1, JSON.stringify(afterRight));

// quiz
await p.evaluate(() => document.querySelector('#qcard').scrollIntoView({ block: 'center' }));
await p.click('#qcard .qopt[data-q="1"]'); await wait(p, 350);
const quizRight = await p.evaluate(() => ({
  right: document.querySelectorAll('#qcard .qopt.is-right').length,
  wrong: document.querySelectorAll('#qcard .qopt.is-wrong').length,
  why: document.querySelector('#qwhy').textContent,
  whyOk: document.querySelector('#qwhy').classList.contains('is-ok'),
  disabled: [...document.querySelectorAll('#qcard .qopt')].every((b) => b.disabled),
}));
ok('quick check: right answer is marked green with an explanation', quizRight.right === 1 && quizRight.wrong === 0 && quizRight.whyOk && /Correct\./.test(quizRight.why) && quizRight.disabled, quizRight.why.slice(0, 60));

// deeper
await p.click('#btnDeeper'); await wait(p, 350);
const deep = await p.evaluate(() => ({
  hidden: document.querySelector('#deeperBody').hidden,
  expanded: document.querySelector('#btnDeeper').getAttribute('aria-expanded'),
  cells: [...document.querySelectorAll('.dg-cell h4')].map((e) => e.textContent),
  glossary: document.querySelectorAll('.gl-item').length,
}));
ok('"Go deeper" reveals analogy, why, mistake, numbers + glossary', deep.hidden === false && deep.expanded === 'true' && deep.cells.length === 4 && deep.glossary >= 2, deep.cells.join(' / '));

// overlay
await p.evaluate(() => window.scrollTo(0, 0));
await p.click('#btnPipeline'); await wait(p, 350);
const ov0 = await p.evaluate(() => ({ open: !document.querySelector('#overlay').hidden, tabs: document.querySelectorAll('.ov-tab').length, pre: !!document.querySelector('.ov-pre') }));
await p.click('[data-ov-tab="gates"]'); await wait(p, 250);
const ovGates = await p.evaluate(() => ({ gates: document.querySelectorAll('.gate').length, fails: document.querySelectorAll('.gate.is-fail').length, label: document.querySelector('.ov-tab.is-on').textContent }));
ok('"How this lesson was built" opens with 3 artifact tabs + gates tab, 0 failing gates', ov0.open && ov0.tabs === 4 && ov0.pre && ovGates.gates >= 32 && ovGates.fails === 0, `${ovGates.gates} gates`);
await p.keyboard.press('Escape'); await wait(p, 250);
const ovClosed = await p.evaluate(() => document.querySelector('#overlay').hidden);
ok('Escape closes the build overlay', ovClosed === true);

await ctx.close();

/* ---------------- fresh page: wrong quiz answer ---------------- */
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p2 = await ctx2.newPage(); watches(p2, 'quiz-wrong');
await p2.goto(BASE, { waitUntil: 'networkidle' }); await p2.waitForFunction(() => !!window.__pilot); await wait(p2, 1000);
await p2.click('#qcard .qopt[data-q="0"]'); await wait(p2, 350);
const quizWrong = await p2.evaluate(() => ({
  wrong: document.querySelectorAll('#qcard .qopt.is-wrong').length,
  right: document.querySelectorAll('#qcard .qopt.is-right').length,
  why: document.querySelector('#qwhy').textContent,
  whyNo: document.querySelector('#qwhy').classList.contains('is-no'),
}));
ok('quick check: a wrong answer is marked red and names the right one with the reason', quizWrong.wrong === 1 && quizWrong.right === 1 && quizWrong.whyNo && /right answer is/.test(quizWrong.why), quizWrong.why.slice(0, 70));
await ctx2.close();

/* ---------------- mobile ---------------- */
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mp = await mctx.newPage(); watches(mp, 'mobile');
await mp.goto(BASE, { waitUntil: 'networkidle' }); await mp.waitForFunction(() => !!window.__pilot); await wait(mp, 1600);
const m0 = await mp.evaluate(() => {
  const vp = document.querySelector('.scene-viewport');
  return { docOverflow: document.documentElement.scrollWidth - window.innerWidth, vpScrollW: vp.scrollWidth, vpClientW: vp.clientWidth, scrollLeft: vp.scrollLeft, height: vp.getBoundingClientRect().height, minScale: window.__pilot.scene().scale };
});
ok('mobile: page itself does not scroll sideways; the figure scrolls inside its frame', m0.docOverflow <= 1 && m0.vpScrollW > m0.vpClientW, `docOverflow ${m0.docOverflow}px · figure ${m0.vpScrollW}px in ${m0.vpClientW}px · scrollLeft ${Math.round(m0.scrollLeft)}`);
ok('mobile: figure slides sideways to the VNet on step 1 (not an empty margin)', m0.scrollLeft > 100 && m0.minScale >= 0.6, `scrollLeft ${Math.round(m0.scrollLeft)} · scale ${m0.minScale.toFixed(2)}`);
// tap through to step 4
for (let i = 0; i < 3; i++) { await mp.tap('#btnNext'); await wait(mp, 1500); }
const m1 = await mp.evaluate(() => {
  const vp = document.querySelector('.scene-viewport');
  return { step: window.__pilot.state.step, scrollLeft: vp.scrollLeft, labels: [...document.querySelectorAll('.flow-label')].map((e) => e.textContent), trayW: document.querySelector('.tray').getBoundingClientRect().width, visible: document.querySelectorAll('.ent.is-visible').length };
});
ok('mobile: Next taps advance to step 4 and the SQL flow is drawn', m1.step === 3 && m1.labels.length === 1 && m1.labels[0] === 'SQL 1433' && m1.visible === 5, JSON.stringify(m1));
ok('mobile: connect strip stacks cleanly (no orphan arrows)', await mp.evaluate(() => [...document.querySelectorAll('.cn-arrow')].every((a) => getComputedStyle(a).display === 'none')));
await mctx.close();

/* ---------------- report ---------------- */
ok('no console errors, page errors, failed requests or HTTP ≥ 400', errs.length === 0, errs.slice(0, 4).join(' | ') || '0 issues');
const finalPassed = results.filter((r) => r.pass).length, finalTotal = results.length;
const report = { generatedAt: new Date().toISOString(), base: BASE, total: finalTotal, passed: finalPassed, failed: finalTotal - finalPassed, ok: finalPassed === finalTotal, steps: stepReport, checks: results };
fs.writeFileSync(path.join(ROOT, 'pipeline', 'audit-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`\n${finalPassed}/${finalTotal} audit checks passed`);
await browser.close();
process.exit(finalPassed === finalTotal ? 0 : 1);
