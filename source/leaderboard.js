/* ══════════════ Leaderboard module (global ranking) ══════════════
   Submits the score once per finished game and shows a global leaderboard.
   All user-facing strings are Chinese; the i18n layer translates them when EN is on. */
(function(){
'use strict';
if(window.__LEADERBOARD_LOADED__) return; window.__LEADERBOARD_LOADED__ = true;

/* ── config ── set by build; API_QS carries the preview token while unpublished */
const API_BASE = window.__LEADERBOARD_API_BASE__ || '';
const API_QS   = window.__LEADERBOARD_API_QS__ || '';
const COURSE_ID = window.__LEADERBOARD_COURSE_ID__ || 'esg';
const SINCE_ISO = '2026-12-31T16:00:00Z';
const SINCE_TS  = Date.parse('2027-01-01T00:00:00+08:00');

if(!API_BASE) return;   // backend URL not configured yet — module stays inert

/* ── access the game's top-level `let state` (global lexical scope, NOT window.state) ── */
function getState(){
  try{ if(typeof state !== 'undefined' && state) return state; }catch(e){}
  return window.state || null;
}
function getScore(){
  try{ if(typeof scoreBreakdown === 'function') return scoreBreakdown(); }catch(e){}
  try{ if(window.scoreBreakdown) return window.scoreBreakdown(); }catch(e){}
  return null;
}

/* ── player identity (local only) ── */
function playerId(){
  let id = null;
  try{ id = localStorage.getItem('sim_player_id'); }catch(e){}
  if(!id){
    id = (crypto.randomUUID ? crypto.randomUUID() : 'p-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
    try{ localStorage.setItem('sim_player_id', id); }catch(e){}
  }
  return id;
}

/* ── fetch helpers ── */
function joinQs(path){
  let u = API_BASE + path;
  if(API_QS){
    const bare = API_QS.replace(/^\?/, '');
    u += (path.indexOf('?') >= 0 ? '&' : '?') + bare;
  }
  return u;
}
function req(method, path, body){
  const ctl = new AbortController();
  const to = setTimeout(()=>ctl.abort(), 8000);
  return fetch(joinQs(path), {
    method,
    headers: body ? {'Content-Type':'application/json'} : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: ctl.signal
  }).finally(()=>clearTimeout(to));
}

/* ── UI: floating button ── */
function ensureButton(){
  if(document.getElementById('lbBtn')) return;
  const b = document.createElement('button');
  b.id = 'lbBtn'; b.type = 'button'; b.textContent = '🏆 榜单';
  b.setAttribute('aria-label','全球积分榜 Global Leaderboard');
  b.addEventListener('click', openPanel);
  /* v119：不浮动——放进顶栏操作区（没有则退回 body） */
  const host = document.getElementById('topbarActions');
  (host || document.body).appendChild(b);
}

/* ── UI: modal panel ── */
function ensurePanel(){
  if(document.getElementById('lbOverlay')) return;
  const ov = document.createElement('div');
  ov.id = 'lbOverlay';
  ov.innerHTML =
    '<div class="lb-panel" role="dialog" aria-label="排行榜">' +
      '<div class="lb-head"><span class="lb-title">🌍 全球积分榜</span>' +
      '<button type="button" class="lb-close" aria-label="关闭">✕</button></div>' +
      '<div class="lb-status" id="lbStatus">加载中…</div>' +
      '<div class="lb-tablewrap"><table class="lb-table">' +
        '<thead><tr><th>名次</th><th>玩家</th><th>积分</th><th>转化人数</th><th>剩余资源</th><th>回合</th><th>结局类型</th><th>日期</th><th>操作</th></tr></thead>' +
        '<tbody id="lbBody"></tbody></table></div>' +
      '<div class="lb-foot" id="lbFoot"></div>' +
    '</div>';
  ov.addEventListener('click', e => { if(e.target === ov) closePanel(); });
  document.body.appendChild(ov);
  ov.querySelector('.lb-close').addEventListener('click', closePanel);
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && ov.classList.contains('open')) closePanel();
  });
}
function openPanel(){ ensurePanel(); document.getElementById('lbOverlay').classList.add('open'); loadBoard(); }
function closePanel(){ const ov = document.getElementById('lbOverlay'); if(ov) ov.classList.remove('open'); }

function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

/* ending badges — same mapping as the ending-page board; i18n layer translates the labels */
const ENDING_LABEL = {'win-excellent':'🏆 非常成功','win-deep':'🚀 超额渗透','win-pass':'✅ 阶段达标',
  'partial-deep':'🌗 部分转化','fail-rebound':'⛔ 未能达标'};

function fmtDateCST(iso){
  if(!iso) return '—';
  const ts = Date.parse(iso);
  if(isNaN(ts)) return String(iso).slice(0, 10);
  const d = new Date(ts + 8 * 3600 * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return mm + '-' + dd + ' ' + hh + ':' + mi;
}

function extractStepsFromState(st){
  if(!st || !Array.isArray(st.history) || !st.history.length) return null;
  return st.history.map((h, idx) => ({
    r: h.round || (idx + 1),
    act: h.actionId || '',
    label: h.actionLabel || '',
    targets: Array.isArray(h.targets) ? h.targets.slice(0, 12) : [],
    cost: typeof h.weeksUsed === 'number' ? h.weeksUsed : null,
    cred: (h.deltas && typeof h.deltas.cred === 'number') ? h.deltas.cred : 0,
    press: (h.deltas && typeof h.deltas.pressure === 'number') ? h.deltas.pressure : 0,
    conv: (h.deltas && typeof h.deltas.converted === 'number') ? h.deltas.converted : 0
  }));
}

function runStepKey(name, score, rounds, resourcesLeft){
  return [String(name || '').trim(), Number(score) || 0, Number(rounds) || 0, Number(resourcesLeft) || 0].join('|');
}

function saveLocalRunSteps(){
  try{
    const st = getState();
    const sc = getScore();
    const steps = extractStepsFromState(st);
    if(!st || !sc || !steps) return;
    const key = runStepKey(st.learnerName || '匿名玩家', sc.total, sc.rounds || Math.max(1, (st.round || 1) - 1), Math.max(0, st.resources || 0));
    const raw = localStorage.getItem('esg_run_steps_v1');
    const arr = raw ? JSON.parse(raw) : [];
    const filtered = (Array.isArray(arr) ? arr : []).filter(x => x && x.key !== key);
    filtered.unshift({ key, steps, ts: Date.now() });
    localStorage.setItem('esg_run_steps_v1', JSON.stringify(filtered.slice(0, 40)));
  }catch(_){}
}

function findLocalRunSteps(e){
  try{
    const raw = localStorage.getItem('esg_run_steps_v1');
    if(!raw) return null;
    const arr = JSON.parse(raw);
    if(!Array.isArray(arr)) return null;
    const key = runStepKey(e.name, e.score, e.rounds, e.resourcesLeft);
    const hit = arr.find(x => x && x.key === key);
    return hit ? hit.steps : null;
  }catch(_){ return null; }
}

function ensureStepsModal(){
  if(document.getElementById('lbStepsOverlay')) return;
  const ov = document.createElement('div');
  ov.id = 'lbStepsOverlay';
  ov.innerHTML =
    '<div class="lbs-panel" role="dialog" aria-label="玩家操作步骤">' +
      '<div class="lbs-head"><span class="lbs-title" id="lbsTitle">📋 操作步骤</span>' +
      '<button type="button" class="lb-close" id="lbsCloseX" aria-label="关闭">✕</button></div>' +
      '<div class="lbs-body" id="lbsBody"></div>' +
      '<div class="lbs-foot"><button type="button" class="lbs-close-btn" id="lbsCloseBtn">关闭</button></div>' +
    '</div>';
  ov.addEventListener('click', e => { if(e.target === ov) closeStepsModal(); });
  document.body.appendChild(ov);
  document.getElementById('lbsCloseX').addEventListener('click', closeStepsModal);
  document.getElementById('lbsCloseBtn').addEventListener('click', closeStepsModal);
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && ov.classList.contains('open')) closeStepsModal();
  });
}
function closeStepsModal(){ const ov = document.getElementById('lbStepsOverlay'); if(ov) ov.classList.remove('open'); }

async function openStepsModal(entry){
  ensureStepsModal();
  const ov = document.getElementById('lbStepsOverlay');
  const title = document.getElementById('lbsTitle');
  const body = document.getElementById('lbsBody');
  const tFn = s => (window.I18N && I18N.lang === 'en' && I18N.t) ? I18N.t(s) : s;
  title.textContent = '📋 操作步骤 · ' + (entry.name || '匿名玩家') + '（' + (entry.score ?? 0) + ' 分 · ' + (entry.rounds ?? '—') + ' 回合）';
  let steps = Array.isArray(entry.steps) && entry.steps.length ? entry.steps : findLocalRunSteps(entry);
  if(!steps && entry.id){
    body.innerHTML = '<div class="lbs-empty">加载中…</div>';
    ov.classList.add('open');
    try{
      const r = await req('GET', '/api/scores/' + encodeURIComponent(entry.id) + '/steps');
      if(r.ok){
        const d = await r.json();
        if(d && Array.isArray(d.steps) && d.steps.length) steps = d.steps;
      }
    }catch(_){}
  }
  if(!steps || !steps.length){
    body.innerHTML = '<div class="lbs-empty">' + esc(tFn('该记录提交时未附带逐轮步骤（需后端同步启用步骤存储后，新打的记录即可跨设备查看完整步骤）。')) + '</div>';
    ov.classList.add('open');
    return;
  }
  body.innerHTML = '<div class="lbs-list">' + steps.map(s => {
    const tg = (s.targets && s.targets.length) ? s.targets.map(x => tFn(x)).join('、') : tFn('全体 12 人');
    const chips = [];
    if(s.cost != null) chips.push('<span class="lbs-chip">耗 ' + s.cost + ' 资源</span>');
    if(s.cred) chips.push('<span class="lbs-chip ' + (s.cred > 0 ? 'good' : 'bad') + '">信誉 ' + (s.cred > 0 ? '+' : '') + s.cred + '</span>');
    if(s.press) chips.push('<span class="lbs-chip ' + (s.press > 0 ? 'bad' : 'good') + '">压力 ' + (s.press > 0 ? '+' : '') + s.press + '</span>');
    if(s.conv > 0) chips.push('<span class="lbs-chip good">转化 +' + s.conv + '</span>');
    return '<div class="lbs-row">' +
      '<div class="lbs-left"><span class="lbs-round">第 ' + s.r + ' 回合</span>' +
      '<div class="lbs-act"><b>' + esc(tFn(s.label || s.act || '')) + '</b><div class="lbs-targets">' + esc(tg) + '</div></div></div>' +
      '<div class="lbs-chips">' + chips.join('') + '</div></div>';
  }).join('') + '</div>';
  ov.classList.add('open');
}

let _lastBoardEntries = [];
async function loadBoard(){
  const status = document.getElementById('lbStatus');
  const body = document.getElementById('lbBody');
  const foot = document.getElementById('lbFoot');
  status.textContent = '加载中…';
  body.innerHTML = ''; foot.textContent = '';
  try{
    const r = await req('GET', '/api/leaderboard?limit=100&since=' + encodeURIComponent(SINCE_ISO) + '&courseId=' + encodeURIComponent(COURSE_ID));
    if(!r.ok) throw new Error('http ' + r.status);
    const data = await r.json();
    const filtered = (data.entries || []).filter(e => e && e.createdAt && Date.parse(e.createdAt) >= SINCE_TS);
    _lastBoardEntries = filtered;
    const rows = filtered.map((e, idx) => {
      const hasSteps = (Array.isArray(e.steps) && e.steps.length) || !!findLocalRunSteps(e);
      return '<tr' + (e.name === lastSubmittedName && e.score === lastSubmittedScore ? ' class="lb-me"' : '') + '>' +
      '<td>' + (idx + 1) + '</td><td>' + esc(e.name) + (e.demo ? ' <span style="opacity:.65;font-size:11px">（演示）</span>' : '') + '</td><td><b>' + e.score + '</b></td>' +
      '<td>' + (e.converted != null ? e.converted + '/12' : '—') + '</td>' +
      '<td>' + (e.resourcesLeft != null ? e.resourcesLeft : '—') + '</td>' +
      '<td>' + (e.rounds ?? '—') + '</td>' +
      '<td>' + (ENDING_LABEL[e.ending] || '—') + '</td>' +
      '<td>' + fmtDateCST(e.createdAt) + '</td>' +
      '<td><button type="button" class="lb-step-btn' + (hasSteps ? '' : ' lb-step-dim') + '" data-idx="' + idx + '">📋 步骤</button></td></tr>';
    }).join('');
    body.innerHTML = rows || '<tr><td colspan="9" class="lb-empty">2027-01-01 起还没有成绩，来做第一个上榜的人</td></tr>';
    body.querySelectorAll('.lb-step-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = _lastBoardEntries[+btn.dataset.idx];
        if(item) openStepsModal(item);
      });
    });
    status.textContent = '2027-01-01 起共 ' + filtered.length + ' 条成绩';
  }catch(err){
    status.textContent = '排行榜服务暂不可用（后端未发布或网络异常）';
  }
  if(!_lastBoardEntries.length) return;
  try{
    const r2 = await req('GET', '/api/players/' + encodeURIComponent(playerId()) + '/best?courseId=' + encodeURIComponent(COURSE_ID) + '&since=' + encodeURIComponent(SINCE_ISO));
    if(r2.ok){
      const b = await r2.json();
      if(b && b.best != null) foot.textContent = '你的最好成绩：' + b.best + ' 分（第 ' + b.bestRank + ' 名 · 共 ' + b.games + ' 局）';
    }
  }catch(err){}
}

/* ── submit on game end (once per run) ── */
let submitted = false;
let lastSubmittedName = null, lastSubmittedScore = null;

/* demo-mode flag: set when the classroom cheat code (cheatFloor) is used this run;
   demo runs are still submitted but always ranked below normal runs */
let demoUsed = false;
try{
  if(typeof window.cheatFloor === 'function'){
    const _origCheat = window.cheatFloor;
    window.cheatFloor = function(){ demoUsed = true; return _origCheat.apply(this, arguments); };
  }
}catch(e){}

function gameSnapshot(){
  try{
    const st = getState();
    if(!st || !st.ended) return null;
    const sc = getScore();
    return {
      playerId: playerId(),
      courseId: COURSE_ID,
      name: (st.learnerName || '匿名玩家').slice(0, 24),
      score: sc && typeof sc.total === 'number' ? sc.total : 0,
      rounds: sc && sc.rounds ? sc.rounds : Math.max(1, (st.round || 1) - 1),
      resourcesLeft: Math.max(0, st.resources || 0),
      converted: sc && typeof sc.conv === 'number' ? sc.conv : undefined,
      ending: (st.endingType || '').slice(0, 120),
      lang: (window.I18N && I18N.lang) || 'zh',
      demo: demoUsed === true,
      steps: extractStepsFromState(st)
    };
  }catch(e){ return null; }
}

async function submitScore(){
  if(submitted) return;
  /* v212：服务端权威模式下成绩由服务端在终局时代提交，客户端跳过，避免双重上榜 */
  if(window.__API_BASE__) return;
  const snap = gameSnapshot();
  if(!snap) return;
  submitted = true;
  try{
    const r = await req('POST', '/api/scores', snap);
    if(r.ok){
      const d = await r.json();
      lastSubmittedName = snap.name; lastSubmittedScore = snap.score;
      toast('🏆 成绩已上榜：第 ' + d.rank + ' 名 / 共 ' + d.total + ' 人');
    }else{
      toast('成绩提交失败（' + r.status + '）');
    }
  }catch(e){
    toast('排行榜服务暂不可用，成绩未提交');
  }
}

/* watch for the ending screen becoming visible (showScreen toggles .active) */
function watchEnding(){
  const target = document.getElementById('screen-ending');
  if(!target){ setTimeout(watchEnding, 1500); return; }
  const mo = new MutationObserver(() => {
    if(target.classList.contains('active')){
      saveLocalRunSteps();
      if(!submitted) setTimeout(submitScore, 800);   // let the ending render settle
    }else{
      submitted = false;   // any restart path deactivates the ending screen
      demoUsed = false;    // new run starts clean
    }
  });
  mo.observe(target, {attributes:true, attributeFilter:['class','style']});
}

/* ── toast ── */
let toastTimer = null;
function toast(msg){
  let t = document.getElementById('lbToast');
  if(!t){
    t = document.createElement('div');
    t.id = 'lbToast';
    t.addEventListener('click', () => { t.classList.remove('show'); openPanel(); });
    document.body.appendChild(t);
  }
  t.textContent = msg + '（点击查看）';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 6000);
}

/* ── boot ── */
function boot(){ ensureButton(); ensurePanel(); watchEnding(); }
if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
})();
