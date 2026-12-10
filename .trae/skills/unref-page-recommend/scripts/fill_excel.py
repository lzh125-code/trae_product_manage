# -*- coding: utf-8 -*-
"""步骤3：将推荐结果写入 Excel 新增列「推荐功能模块」（放在「排查结果」之后）

用法:
  python fill_excel.py --xlsx "未引用页面排查清单.xlsx" --recommend recommend.json [--column "推荐功能模块"]

说明:
  - 对所有非「汇总」sheet 生效（全部页面 + 按作者 sheet），按 pageId 匹配
  - 保留原有列与样式；insert_cols 会丢失超链接，脚本会自动恢复「链接」列 hyperlink
"""
import json
import io
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
import openpyxl
from openpyxl.utils import get_column_letter
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side

header_font = Font(bold=True, color='FFFFFF', size=11)
header_fill = PatternFill('solid', fgColor='4472C4')
thin = Side(style='thin', color='999999')
border = Border(left=thin, right=thin, top=thin, bottom=thin)
wrap = Alignment(vertical='top', wrap_text=True)
center = Alignment(vertical='center', horizontal='center', wrap_text=True)


def main():
    argv = sys.argv[1:]
    xlsx = recommend_path = column = None
    i = 0
    while i < len(argv):
        if argv[i] == '--xlsx':
            xlsx = argv[i + 1]
        elif argv[i] == '--recommend':
            recommend_path = argv[i + 1]
        elif argv[i] == '--column':
            column = argv[i + 1]
        i += 1
    if not xlsx or not recommend_path:
        print(__doc__)
        sys.exit(1)
    column = column or '推荐功能模块'

    rec = {o['id']: o['推荐'] for o in json.load(open(recommend_path, encoding='utf-8'))}
    print('推荐记录数:', len(rec))

    wb = openpyxl.load_workbook(xlsx)
    total = 0
    for sn in wb.sheetnames:
        if sn == '汇总':
            continue
        ws = wb[sn]
        hdr = [c.value for c in ws[1]]
        if column in hdr:  # 幂等：已存在目标列则跳过
            print(f'[{sn}] 已存在「{column}」列，跳过')
            continue
        # 定位「链接」列，在其前插入新列（找不到则追加到末尾）
        link_i = next((i for i, h in enumerate(hdr, start=1) if h and '链接' in str(h)), None)
        if link_i is None:
            link_i = ws.max_column + 1
        ws.insert_cols(link_i)
        h = ws.cell(1, link_i)
        h.value = column
        h.font = header_font
        h.fill = header_fill
        h.alignment = center
        h.border = border
        cnt = 0
        for r in range(2, ws.max_row + 1):
            pid = ws.cell(r, 1).value
            if pid is None:
                continue
            c = ws.cell(r, link_i)
            c.value = rec.get(str(pid), '')
            c.alignment = wrap
            c.border = border
            cnt += 1
        # 恢复被 insert_cols 破坏的「链接」列超链接（此时位于 link_i+1）
        n_link = 0
        for r in range(2, ws.max_row + 1):
            lc = ws.cell(r, link_i + 1)
            v = lc.value
            if isinstance(v, str) and v.startswith('http'):
                lc.hyperlink = v
                lc.style = 'Hyperlink'
                n_link += 1
        ws.column_dimensions[openpyxl.utils.get_column_letter(link_i)].width = 18
        ws.column_dimensions[openpyxl.utils.get_column_letter(link_i + 1)].width = 44
        print(f'[{sn}] 推荐 {cnt} 行 | 恢复超链接 {n_link}')
        total += cnt

    wb.save(xlsx)
    print('完成，共写入', total, '个推荐 ->', xlsx)


if __name__ == '__main__':
    main()
