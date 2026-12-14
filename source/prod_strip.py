# v212 生产包剥离：从游戏 HTML 中删除服务端机制代码（防抄袭）
# 只处理「整段删除的函数」与「替换为存根的函数」；其余机制函数前端渲染仍需，保留。
import re

def _find_matching(s, open_idx):
    depth = 0; i = open_idx; n = len(s); mode = None
    while i < n:
        c = s[i]; nx = s[i+1] if i+1 < n else ''
        if mode == 'q1':
            if c == '\\': i += 2; continue
            if c == "'": mode = None
        elif mode == 'q2':
            if c == '\\': i += 2; continue
            if c == '"': mode = None
        elif mode == 'tpl':
            if c == '\\': i += 2; continue
            if c == '`': mode = None
        elif mode == 'lc':
            if c == '\n': mode = None
        elif mode == 'bc':
            if c == '*' and nx == '/': mode = None; i += 2; continue
        else:
            if c == '/' and nx == '/': mode = 'lc'; i += 2; continue
            if c == '/' and nx == '*': mode = 'bc'; i += 2; continue
            if c == "'": mode = 'q1'
            elif c == '"': mode = 'q2'
            elif c == '`': mode = 'tpl'
            elif c == '{': depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0: return i
        i += 1
    raise RuntimeError('unbalanced at %d' % open_idx)

# 整体删除的函数（生产包中前端用不到 / 只允许服务端持有的机制）
STRIP_FNS = '''
applyConsequences applyGain affectTargets affectAll affectNonAdopters handleConversions
groupResisterReaction soloResisterReaction contagionStrength spillEdges spillConcentration
applySpill spillMerge softeningBonus updateTrust seedTrust decayUntouched tickSoftening
softenNeighbors thresholdLock broadLockRate preferenceMultiplier stageFit stageTierOf
bestStageOf stageFitTag broadResistanceFactor checkTippingPoint scoreThisRound orgCoef
roundsUsed checkEnding loseOrWin replacedList replacedCount
'''.split()

# 替换为存根的函数（前端在服务端模式下只消费服务端算好的值）
STUBS = {
 'executeTurnCore': "function executeTurnCore(){ /* 生产包：机制在服务端结算 */ return false; }",
 'scoreBreakdown': "function scoreBreakdown(){ if(!state.ended&&state.liveScore&&state.liveScoreAt===state.round) return state.liveScore; if(state.final&&state.final.breakdown) return state.final.breakdown; return {total:0,parts:{outcome:0,efficiency:0,orgPct:0},conv:0,need:0,rounds:1,rate:0,coef:1,orgPct:0,totalPeople:12}; }",
 'scoreGrade': "function scoreGrade(){ if(state.final&&state.final.grade) return state.final.grade; return {k:'?',label:''}; }",
}

# 整体删除的常量
STRIP_CONSTS = ['TRUST_INFORMAL', 'SPILL_RADIUS', 'SPILL_FORMAL', 'SPILL_DIR', 'SPILL_INFORMAL', 'BROAD_LOCK_RATE']

def prod_strip(html):
    removed = []
    # 1) ACTION_RUNNERS 区块：const 声明 + 全部赋值（到 runAction 之前）
    i = html.index('const ACTION_RUNNERS={};')
    j = html.index('function runAction(')
    html = html[:i] + 'const ACTION_RUNNERS={};   /* 生产包：动作逻辑在服务端 */\n' + html[j:]
    removed.append('ACTION_RUNNERS block')

    # 2) 函数删除
    for name in STRIP_FNS:
        pat = 'function %s(' % name
        k = html.find(pat)
        if k < 0:
            raise RuntimeError('strip fn not found: ' + name)
        b = html.index('{', k)
        e = _find_matching(html, b)
        # 连同前导空行注释一起删（最多回溯到上一个 }\n 或 ;\n）
        st = k
        while st > 0 and html[st-1] in ' \t': st -= 1
        while st > 1 and html[st-2:st] == '\n\n': st -= 1
        html = html[:st] + html[e+1:].lstrip('\n') if False else html[:st] + html[e+1:]
        removed.append('fn ' + name)

    # 3) 存根替换
    for name, stub in STUBS.items():
        pat = 'function %s(' % name
        k = html.find(pat)
        if k < 0:
            raise RuntimeError('stub fn not found: ' + name)
        b = html.index('{', k)
        e = _find_matching(html, b)
        st = k
        while st > 0 and html[st-1] in ' \t': st -= 1
        html = html[:st] + stub + html[e+1:]
        removed.append('stub ' + name)

    # 4) 常量删除（const NAME = ... ; 单语句）
    for name in STRIP_CONSTS:
        pat = 'const %s' % name
        k = html.find(pat)
        if k < 0: continue
        # 找到语句结束分号（括号配平）
        i2 = k + len(pat); depth = 0; mode = None
        e = None
        while i2 < len(html):
            c = html[i2]
            if mode == 'q1':
                if c == '\\': i2 += 2; continue
                if c == "'": mode = None
            elif mode == 'q2':
                if c == '\\': i2 += 2; continue
                if c == '"': mode = None
            elif mode == 'tpl':
                if c == '\\': i2 += 2; continue
                if c == '`': mode = None
            else:
                if c == "'": mode = 'q1'
                elif c == '"': mode = 'q2'
                elif c == '`': mode = 'tpl'
                elif c in '([{': depth += 1
                elif c in ')]}': depth -= 1
                elif c == ';' and depth == 0: e = i2 + 1; break
            i2 += 1
        if e is None: raise RuntimeError('const end not found: ' + name)
        st = k
        while st > 0 and html[st-1] in ' \t': st -= 1
        html = html[:st] + html[e:].lstrip('\n')
        removed.append('const ' + name)

    return html, removed

if __name__ == '__main__':
    src = open('game.html', encoding='utf-8').read()
    out, removed = prod_strip(src)
    open('game_stripped.html', 'w', encoding='utf-8').write(out)
    print('removed:', len(removed))
    for r in removed: print(' -', r)
