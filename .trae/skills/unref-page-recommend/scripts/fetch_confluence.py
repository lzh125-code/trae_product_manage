# -*- coding: utf-8 -*-
"""步骤1：批量抓取 Confluence 页面正文（并发 + 限速 + 指数退避重试）

用法:
  python fetch_confluence.py ids.txt [--out-dir .] [--workers 5]

输入:
  ids.txt        每行一个 pageId（会自动去除 Windows \\r 换行符）
  或 pages.json  [{id,title,path},...]（取其中的 id）
  config/config.json  {"confluence":{"host":"...","username":"...","password":"..."}}

输出:
  page_{id}.json  每个页面完整数据（含 body.storage.value / version / history / title）
"""
import json
import os
import re
import sys
import time
import base64
import io
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

CFG = json.load(open('config/config.json', encoding='utf-8'))
AUTH = 'Basic ' + base64.b64encode(
    (CFG['confluence']['username'] + ':' + CFG['confluence']['password']).encode()
).decode()


def parse_ids(path):
    """支持 ids.txt（每行一个）或 pages.json（[{id,title,path}]）"""
    if path.endswith('.json'):
        data = json.load(open(path, encoding='utf-8'))
        return [str(p['id']) for p in data]
    txt = open(path, encoding='utf-8').read().replace('\r', '')  # 关键：Windows 换行
    return [x.strip() for x in txt.split('\n') if x.strip()]


def fetch_one(page_id, out_dir, lock, interval):
    with lock:
        time.sleep(interval)  # 请求间隔限速
    url = f"http://{CFG['confluence']['host']}/rest/api/content/{page_id}?expand=body.storage,version,history"
    req = urllib.request.Request(url, headers={'Authorization': AUTH})
    for attempt in range(4):  # 指数退避：0.5s/1s/2s
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                data = json.loads(r.read().decode('utf-8'))
            with open(os.path.join(out_dir, f'page_{page_id}.json'), 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
            print('OK  ', page_id, data.get('title', ''), 'ver', data.get('version', {}).get('number'))
            return True
        except Exception as e:
            if attempt == 3:
                print('FAIL', page_id, e)
                return False
            time.sleep(0.5 * (2 ** attempt))
    return False


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    ids_file = args[0]
    out_dir = '.'
    workers = 5
    interval = 0.3
    i = 1
    while i < len(args):
        if args[i] == '--out-dir':
            out_dir = args[i + 1]
            i += 2
        elif args[i] == '--workers':
            workers = int(args[i + 1])
            i += 2
        else:
            i += 1
    os.makedirs(out_dir, exist_ok=True)
    ids = parse_ids(ids_file)
    print(f'待抓取 {len(ids)} 个页面，并发 {workers}，输出到 {out_dir}')

    lock = threading.Lock()
    ok = 0
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(fetch_one, pid, out_dir, lock, interval) for pid in ids]
        for f in as_completed(futs):
            if f.result():
                ok += 1
    print(f'完成：{ok}/{len(ids)}')


if __name__ == '__main__':
    main()
