# -*- coding: utf-8 -*-
"""步骤2：为未引用页面推荐最可能加入的功能模块（多信号加权评分）

用法:
  python recommend.py --xlsx "未引用页面排查清单.xlsx" [--features feature_rows.json] [--bodies .] [--out recommend.json]
  python recommend.py --pages pages.json [--features ...] [--bodies .] [--out recommend.json]

输入:
  --xlsx     从 Excel「全部页面」sheet 读取页面清单（列1=pageId, 列2=标题, 列3=树路径）
  --pages    pages.json: [{"id","title","path"}]（路径用 / 分隔的树层级标题）
  --features feature_rows.json: 功能点列表（字段: 模块/功能点/链接pageIds）
  --bodies   page_{id}.json 所在目录（正文用于词频信号）

输出:
  recommend.json: [{"id","title","推荐","分","依据"}]

评分规则详见 SKILL.md，核心要点：
- 树路径级标题为主信号，正文词频仅辅助
- 功能点通用词过滤 GENERIC_PT；2字模块名不参与正文词频
- 编号匹配需主题词重叠（≥3字 或 非通用2字）
- 无强信号 → 正文启发式 → 跟单社区分支兜底 → 其他
"""
import json
import os
import re
import sys
import io
from collections import Counter

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

# ---------------- 通用词表 ----------------
GENERIC_PT = {'展示', '删除', '编辑', '查看', '搜索', '显示', '详情', '列表', '记录', '设置', '其他',
              '添加', '新增', '修改', '优化', '调整', '说明', '弹窗', '提示', '跳转', '进入', '选择',
              '提交', '确认', '取消', '保存', '加载', '缓存', '同步', '校验', '判断', '处理', '操作',
              '功能', '页面', '信息', '数据', '金额', '时间', '状态', '类型', '方式', '内容', '入口',
              '交易', '提示语', '样式', '接口', '文案', '模式', '布局', '图片', '语言', '字体', '模块'}

GEN_2 = {'创建', '编辑', '优化', '调整', '设计', '功能', '页面', '信息', '数据', '展示', '操作', '处理',
         '设置', '选择', '进入', '显示', '查看', '详情', '列表', '状态', '类型', '方式', '内容', '入口',
         '其他', '切换', '样式', '接口', '文案', '提交', '确认', '取消', '保存', '加载', '缓存', '同步',
         '校验', '判断', '时间', '金额', '提示', '跳转', '新增', '删除', '修改', '搜索', '记录', '添加',
         '说明', '更新', '支持', '增加', '关闭', '恢复', '请求', '返回', '以及'}


def strip_code(t):
    return re.sub(r'^\d+[_\-]?', '', t).strip()


def strip_tags(h):
    t = re.sub(r'<[^>]+>', '', h or '')
    return t.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>').replace('\u3000', ' ').strip()


def overlap_ok(a, b):
    """a、b 是否存在主题词重叠：≥3 字公共子串 或 非通用 2 字公共子串"""
    a = strip_code(a)
    b = strip_code(b)
    if len(a) < 2 or len(b) < 2:
        return False
    for i in range(len(a) - 2):
        if a[i:i + 3] in b:
            return True
    for i in range(len(a) - 1):
        s2 = a[i:i + 2]
        if s2 in b and s2 not in GEN_2:
            return True
    return False


# ---------------- 模块关键词库 ----------------
def build_mods(features_path, bodies_dir):
    rows = json.load(open(features_path, encoding='utf-8'))
    mods = {}
    for r in rows:
        m = r.get('模块')
        if not m:
            continue
        mods.setdefault(m, {'name': m, 'pts': [], 'docs': [], 'nums': []})
        pt = r.get('功能点')
        if pt and pt not in GENERIC_PT and pt != m and pt not in mods[m]['pts']:
            mods[m]['pts'].append(pt)
        for pid in r.get('链接pageIds', []):
            f = os.path.join(bodies_dir, f'page_{pid}.json')
            if os.path.exists(f):
                d = json.load(open(f, encoding='utf-8'))
                t = d.get('title', '')
                if t not in mods[m]['docs']:
                    mods[m]['docs'].append(t)
                nm = re.match(r'^(\d+)', t)
                if nm and nm.group(1) not in mods[m]['nums']:
                    mods[m]['nums'].append(nm.group(1))
    for m, info in mods.items():
        c = Counter()
        for doc in info['docs']:
            nm = re.match(r'^(\d+)', doc)
            if nm:
                c[nm.group(1)] += 1
        info['home'] = c.most_common(1)[0][0] if c else None
    return mods


# ---------------- 评分 ----------------
def score_page(page, mods, bodies_dir):
    levels_raw = [x.strip() for x in page['path'].split('/') if x.strip()]
    levels = [strip_code(x) for x in levels_raw]
    nums = [m.group(1) for m in [re.match(r'^(\d+)', x) for x in levels_raw] if m]
    deepest = nums[-1] if nums else None
    title = strip_code(page['title'])
    body = ''
    f = os.path.join(bodies_dir, f'page_{page["id"]}.json')
    if os.path.exists(f):
        d = json.load(open(f, encoding='utf-8'))
        body = strip_tags(d.get('body', {}).get('storage', {}).get('value', ''))[:4000]

    scores, hits, strong, bcounts = {}, {}, {}, {}
    for m, info in mods.items():
        if m == '其他':
            continue
        s, hk, sg = 0, [], False
        # 1) 树路径级标题 含模块名（强）
        if info['name']:
            for lv in levels:
                if info['name'] in lv:
                    s += 100
                    hk.append(f'树:{info["name"]}')
                    sg = True
                    break
        # 2) 树路径级标题 含功能点名（强）
        for pt in info['pts']:
            if pt in levels:
                s += 60
                hk.append(f'树:{pt}')
                sg = True
        # 3) 树路径级标题编号 == 模块文档编号 且主题词重叠（每模块至多+50，强）
        for n in nums:
            if n not in info['nums']:
                continue
            got = False
            for doc in info['docs']:
                dn = re.match(r'^(\d+)', doc)
                if not dn or dn.group(1) != n:
                    continue
                for lv in levels_raw:
                    if overlap_ok(lv, doc):
                        s += 50
                        hk.append(f'编号:{n}')
                        sg = True
                        got = True
                        break
                if got:
                    break
            break
        # 4) 树路径级标题 含文档标题（去编号，强）
        for doc in info['docs']:
            dc = strip_code(doc)
            if len(dc) < 4:
                continue
            for lv in levels:
                if dc in lv:
                    s += 40
                    hk.append(f'树:{dc[:12]}')
                    sg = True
                    break
        # 5) 页面标题 含模块名（强）
        if info['name'] and info['name'] in title:
            s += 30
            hk.append(f'标题:{info["name"]}')
            sg = True
        # 6) 页面标题 含功能点名（弱）
        for pt in info['pts']:
            if pt in title:
                s += 20
                hk.append(f'标题:{pt}')
        # 7) 页面标题 含文档标题（去编号，强）
        for doc in info['docs']:
            dc = strip_code(doc)
            if len(dc) < 4:
                continue
            if dc in title:
                s += 15
                hk.append(f'标题:{dc[:12]}')
                sg = True
        # 8) 正文 模块名词频（+3/次，封顶45；仅≥3字模块名）
        if info['name'] and len(info['name']) >= 3:
            c = body.count(info['name'])
            bcounts[m] = c
            if c > 0:
                s += min(c, 15) * 3
                hk.append(f'正文:{info["name"]}×{c}')
        # 9) 分支亲和度：页面最深编号在模块主编号之下，且树路径与模块文档有主题重叠（强）
        if (deepest and info['home'] and deepest.startswith(info['home'])
                and any(overlap_ok(lv, doc) for lv in levels_raw for doc in info['docs'])):
            s += 30
            hk.append(f'分支:{info["home"]}')
            sg = True
        scores[m], hits[m], strong[m] = s, hk, sg

    # ---- 决策 ----
    if not any(v > 0 for v in scores.values()):
        top = None
    else:
        top = max(scores, key=lambda m: scores[m])
    if top and strong[top]:
        return top, scores[top], hits[top]
    # 正文启发式：最高 ≥6 且 ≥2×次高
    bc = sorted(((c, m) for m, c in bcounts.items() if c > 0), reverse=True)
    if bc and bc[0][0] >= 6 and (len(bc) < 2 or bc[0][0] >= 2 * bc[1][0]):
        m = bc[0][1]
        return m, scores[m], hits[m]
    # 跟单社区分支兜底 → 策略信号
    if any('跟单社区' in lv for lv in levels):
        return '策略信号', 0, ['树:跟单社区']
    return None, 0, []


# ---------------- 入口 ----------------
def parse_args(argv):
    d = {'features': 'feature_rows.json', 'bodies': '.', 'out': 'recommend.json'}
    for i in range(len(argv)):
        if argv[i] == '--xlsx':
            d['xlsx'] = argv[i + 1]
        elif argv[i] == '--pages':
            d['pages'] = argv[i + 1]
        elif argv[i] == '--features':
            d['features'] = argv[i + 1]
        elif argv[i] == '--bodies':
            d['bodies'] = argv[i + 1]
        elif argv[i] == '--out':
            d['out'] = argv[i + 1]
    return d


def main():
    a = parse_args(sys.argv[1:])
    if 'xlsx' not in a and 'pages' not in a:
        print(__doc__)
        sys.exit(1)
    if 'xlsx' in a:
        import openpyxl
        wb = openpyxl.load_workbook(a['xlsx'])
        ws = wb['全部页面']
        pages = []
        for row in ws.iter_rows(min_row=2, values_only=True):
            if row[0] is None:
                continue
            pages.append({'id': str(row[0]), 'title': row[1], 'path': row[2] or ''})
    else:
        pages = json.load(open(a['pages'], encoding='utf-8'))
        pages = [{'id': str(p['id']), 'title': p.get('title', ''), 'path': p.get('path', '')} for p in pages]

    mods = build_mods(a['features'], a['bodies'])
    print(f'模块数: {len(mods)} | 页面数: {len(pages)}')

    out = []
    for p in pages:
        top, sc, hk = score_page(p, mods, a['bodies'])
        out.append({
            'id': p['id'], 'title': p['title'],
            '推荐': top or '其他',
            '分': sc,
            '依据': '、'.join(hk[:6]) if top else '（无强信号，建议人工确认）',
        })
    json.dump(out, open(a['out'], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'完成: {len(out)} 页 -> {a["out"]}')


if __name__ == '__main__':
    main()
