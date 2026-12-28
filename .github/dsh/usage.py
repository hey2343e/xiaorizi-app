#!/usr/bin/env python3
"""把这次运行用了多少 token 加起来，只打印数字。用法：usage.py <DSH_HOME>/sessions
DSH 的会话记录里，每次请求有一个 {"type": "usage", "usage": {...}}；输入、命中缓存、写缓存三个数互不重叠。"""
import io
import json
import pathlib
import subprocess
import sys

KEYS = ('inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens')


def text_lines(path):
    if path.suffix == '.zstd':  # 每条记录压成一段，接在一起
        try:
            raw = subprocess.run(['zstd', '-dcq', str(path)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
        except FileNotFoundError:
            print('这台机器没有 zstd，解不开会话记录')
            raw = b''
        return io.StringIO(raw.decode('utf-8', 'ignore'))
    return path.open(encoding='utf-8', errors='ignore')


def usages(node):
    stack = [node]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            usage = item.get('usage')
            if isinstance(usage, dict) and 'outputTokens' in usage and 'inputTokens' in usage:
                yield tuple(int(usage.get(key) or 0) for key in KEYS)
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)


total = [0, 0, 0, 0]
calls = 0
kinds = {}
for path in pathlib.Path(sys.argv[1]).rglob('*'):
    if not path.is_file():
        continue
    kinds[path.suffix or '无后缀'] = kinds.get(path.suffix or '无后缀', 0) + 1
    if path.suffix not in ('.jsonl', '.zstd'):
        continue
    with text_lines(path) as lines:
        for line in lines:
            if 'outputTokens' not in line:
                continue
            try:
                found = set(usages(json.loads(line)))  # 同一行里重复写的只算一次
            except ValueError:
                continue
            for one in found:
                calls += 1
                total = [a + b for a, b in zip(total, one)]

if calls:
    fresh, read, write, out = total
    print(f'【用量】请求 {calls} 次；输入 {fresh + write:,}，命中缓存 {read:,}，输出 {out:,}，合计 {sum(total):,} token')
else:
    print('【用量】没找到记录；文件种类：' + '、'.join(f'{k} {v}' for k, v in sorted(kinds.items())))
