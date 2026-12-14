/* mechanics.js — v212 服务端机制核心加载器（AUTO-GENERATED 载体，逻辑同源于 game.html 主脚本）
   原理：把前端主脚本原样跑在 Node vm 里，浏览器全局用吸收桩替代；
   机制函数与前端是【同一份代码】，不存在移植漂移。
   服务端只允许通过 MECH.runWith / MECH.api 访问，禁止直接碰内部 state。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'game_main_script.js'), 'utf-8');

/* 吸收桩：任何属性访问/调用都返回自身，吞下一切 UI/DOM 交互 */
function absorbing() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;         // 别当 thenable
      if (k === 'length') return 0;
      if (k === 'toString') return () => '';
      if (k === 'valueOf') return () => 0;
      return proxy;
    },
    set() { return true; },
    apply() { return proxy; },
    construct() { return proxy; },
    has() { return true; },
  });
  return proxy;
}
const ABS = absorbing();
/* 混合桩：优先读真实属性（window.xxx 配置），缺失时吸收一切调用 */
function hybrid(real) {
  return new Proxy(function () {}, {
    get(t, k) {
      if (k in real) return real[k];
      return ABS;
    },
    set(t, k, v) { real[k] = v; return true; },
    has(t, k) { return true; },
    apply() { return ABS; },
  });
}

const storageMem = {};
const ctx = {
  console,
  Math, JSON, Date, Set, Map, WeakMap, Promise, Error, RegExp, Number, String, Boolean, Array, Object,
  parseInt, parseFloat, isNaN, isFinite, NaN, Infinity, undefined,
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
  requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
  crypto: { randomUUID: () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); }) },
  fetch: undefined,
  ResizeObserver: function(){ return { observe(){}, unobserve(){}, disconnect(){} }; },
  IntersectionObserver: function(){ return { observe(){}, unobserve(){}, disconnect(){} }; },
  MutationObserver: function(){ return { observe(){}, disconnect(){} }; },
  matchMedia: () => ({ matches:false, addEventListener(){}, addListener(){} }),
  window: null,
  document: ABS,
  navigator: ABS,
  localStorage: undefined,
  sessionStorage: undefined,
  alert: () => {}, prompt: () => null,
  I18N: { lang: 'zh', set() {}, t(s) { return s; } },
  safeStorage: {
    getItem: k => (k in storageMem ? storageMem[k] : null),
    setItem: (k, v) => { storageMem[k] = String(v); },
    removeItem: k => { delete storageMem[k]; },
  },
};
ctx.window = hybrid({ I18N: ctx.I18N, __LEADERBOARD_COURSE_ID__: 'esg' });
vm.createContext(ctx);

const epilogue = `
;globalThis.__MECH__ = {
  runWith(s, fn){ const prev = state; state = s; try { return fn(); } finally { state = prev; } },
  api(){
    return {
      initState, validateTurn, executeTurnCore, checkEnding, loseOrWin,
      scoreBreakdown, scoreGrade, convertedCount, convertedRate, passTotal,
      actionCost, tCountOk, tRangeText, clamp, updateStatus,
      ACTIONS, PEOPLE,
    };
  },
};`;

vm.runInContext(src + epilogue, ctx, { filename: 'game_main_script.js' });
const MECH = ctx.__MECH__;
if (!MECH) throw new Error('mechanics load failed');
module.exports = MECH;
