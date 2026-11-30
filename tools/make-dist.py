"""配布用 zip を作る: python tools/make-dist.py

自分の設定（overlay-settings.js）や OBS のアカウント名（obs-account.js）、テストは入れない。
zip の中は「twitch-emote-overlay/」フォルダ1つにまとめる。
"""
import io
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'dist')
OUT = os.path.join(OUT_DIR, 'スタンプ連動オーバーレイ.zip')
TOP = 'twitch-emote-overlay/'

APP = [
    'settings.html', 'settings.css', 'settings.js',
    'overlay.html', 'overlay.css', 'overlay.js',
    'twitch-chat.js', 'config.js', 'channel-info.js',
    'name-style.js', 'name-style.css',
]
FILES = [
    '設定を開く.bat',
    'overlay.html', 'settings.html', 'boot.js',   # 入口（GitHub の最新版を読み込む）
    'README.md',
    'tools/open-settings.ps1',
] + ['app/' + f for f in APP]                     # この PC の版（ネットが無いとき用）
GUIDE = 'tools/はじめにお読みください.txt'   # zip ではいちばん上に置く


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
        for rel in FILES:
            z.write(os.path.join(ROOT, rel), TOP + rel)
        # 説明書は、メモ帳で確実に読めるよう BOM つき UTF-8・CRLF にする
        text = io.open(os.path.join(ROOT, GUIDE), encoding='utf-8').read().replace('\r\n', '\n').replace('\n', '\r\n')
        z.writestr(TOP + 'はじめにお読みください.txt', '﻿' + text)
    with zipfile.ZipFile(OUT) as z:
        names = z.namelist()
    print(OUT)
    for n in names:
        print('  ' + n)


if __name__ == '__main__':
    main()
