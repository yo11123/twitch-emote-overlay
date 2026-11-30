"""更新を公開する: python tools/publish.py "変更の説明"

1. テストを通す（失敗したら公開しない）
2. version.json の版を上げる（GitHub 側の読み込みの古いキャッシュを避けるため）
3. 配布用 zip を作り直す
4. GitHub に push する → 数分で GitHub Pages に出て、渡した人の側も次に開いたとき最新版になる
"""
import datetime
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRAILER = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'


def run(cmd):
    print('$ ' + ' '.join(cmd))
    subprocess.run(cmd, cwd=ROOT, check=True)


def main():
    message = sys.argv[1] if len(sys.argv) > 1 else '更新'
    run(['node', '--test', 'test/twitch-chat.test.mjs', 'test/channel-info.test.mjs'])

    path = os.path.join(ROOT, 'version.json')
    today = datetime.date.today().strftime('%Y.%m.%d')
    old = json.load(open(path, encoding='utf-8')).get('version', '')
    n = int(old.rsplit('-', 1)[1]) + 1 if old.startswith(today + '-') else 1
    version = '%s-%d' % (today, n)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'version': version}, f, indent=2)
        f.write('\n')
    print('version:', version)

    run([sys.executable, '-I', os.path.join('tools', 'make-dist.py')])
    run(['git', 'add', '-A'])
    run(['git', 'commit', '-m', message + ' (' + version + ')\n\n' + TRAILER])
    run(['git', 'push'])
    print('公開しました。数分で https://yo11123.github.io/twitch-emote-overlay/ に反映されます。')


if __name__ == '__main__':
    main()
