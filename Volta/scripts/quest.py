#!/usr/bin/env python3
"""VOLTA · helper for a pilot round on a Meta Quest 3 connected to this computer by USB (adb).

  python3 scripts/quest.py open [条件码]    start scripts/serve.py if it is not running, adb reverse, open /xr in
                                             the Quest browser, then log the headset's frame rate until Ctrl+C
  python3 scripts/quest.py pull [--all]     copy the newest VR export (volta-xr-demo-*.json) from the headset's
                                             Download folder to exports/quest/ and check it with
                                             scripts/check-record.mjs (needs Node.js)

On Windows, write `py` or `python` instead of `python3`. Needs adb (Android platform-tools, or the copy inside
Meta Quest Developer Hub, on PATH) and developer mode on the headset. Someone still has to wear the headset and
press "进入 VR": this script only does the computer's part. Nothing leaves this computer: pulled records and
frame-rate logs stay in exports/quest/ (gitignored). Not yet run against a real headset (2026-12-18).
"""
import argparse
import re
import shutil
import statistics
import subprocess
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "exports" / "quest"
BROWSER = "com.oculus.browser"
DOWNLOADS = "/sdcard/Download"
CODE = re.compile(r"^[0-9A-HJKMNP-TV-Z]{3}$")              # the condition codes of app/condition.mjs
EXPORT = re.compile(r"^volta-xr-demo-[0-9A-HJKMNP-TV-Z]{3}-[0-9a-f]{4}(?: \(\d+\))?\.json$")
FPS = re.compile(r"FPS=(\d+)/(\d+)")                         # the headset's VrApi log line, about once a second
TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}


def die(message):
    print(message, file=sys.stderr)
    sys.exit(1)


def adb_path():
    exe = shutil.which("adb")
    if not exe:
        die("找不到 adb。请安装 Android platform-tools（或 Meta Quest Developer Hub），并把 adb 所在的文件夹加入 PATH。")
    return exe


def adb(args, *, serial=None, check=True, timeout=30):
    command = [adb_path()] + (["-s", serial] if serial else []) + list(args)
    result = subprocess.run(command, capture_output=True, timeout=timeout, **TEXT)
    if check and result.returncode != 0:
        die("adb %s 没有成功：%s" % (" ".join(args[:2]), (result.stderr or result.stdout).strip()[-300:]))
    return result


def headset(serial):
    """Make sure exactly one authorised device is connected (or the one named with --serial)."""
    rows = [line.split("\t") for line in adb(["devices"]).stdout.splitlines()[1:] if "\t" in line]
    if serial:
        rows = [r for r in rows if r[0] == serial]
    ready = [r[0] for r in rows if r[1] == "device"]
    if not ready and any(r[1] == "unauthorized" for r in rows):
        die("头显还没有允许这台电脑调试：戴上头显，在“允许 USB 调试”的提示中选择允许，然后重试。")
    if not ready:
        die("没有找到头显：请用 USB-C 线连接，并确认头显已开启开发者模式。")
    if len(ready) > 1:
        die("连接了不止一台设备，请加 --serial 指定其中一台（adb devices 可以列出）。")
    return ready[0]


def server_up(port):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # localhost never goes through a proxy
    try:
        with opener.open("http://127.0.0.1:%d/xr" % port, timeout=2) as response:
            return response.status == 200
    except Exception:
        return False


def start_server(port):
    if server_up(port):
        print("本机服务已经在运行：http://127.0.0.1:%d/xr" % port)
        return None
    server = subprocess.Popen([sys.executable, str(ROOT / "scripts" / "serve.py"), str(port)], cwd=str(ROOT))
    for _ in range(50):
        if server_up(port):
            return server
        if server.poll() is not None:
            die("scripts/serve.py 没能启动（端口 %d 可能被占用）。" % port)
        time.sleep(0.2)
    server.terminate()
    die("scripts/serve.py 没有在 10 秒内响应。")


def summarise(samples):
    if not samples:
        print("没有收到帧率日志。这个系统版本可能不输出 VrApi 日志，可以改用 OVR Metrics Tool 查看帧率。")
        return
    fps = [f for _, f, _ in samples]
    hz = samples[-1][2]
    low = sum(1 for _, f, h in samples if f < 0.9 * h)
    print("帧率样本 %d 个（约每秒一个）：中位数 %s，最低 %d，刷新率 %d Hz；低于刷新率 90%% 的样本 %d 个。"
          % (len(fps), statistics.median(fps), min(fps), hz, low))
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / ("fps-%s.csv" % datetime.now().strftime("%Y%m%d-%H%M%S"))
    path.write_text("seconds,fps,refresh_hz\n" + "".join("%s,%d,%d\n" % s for s in samples), encoding="utf-8")
    print("帧率记录已存到 %s" % path.relative_to(ROOT))


def open_page(code, port, serial):
    if code and not CODE.match(code.upper()):
        die("条件码应为 3 个字符，例如 7VD（研究者页 app/research.html 会列出）。")
    serial = headset(serial)
    server = start_server(port)
    logcat = None
    samples = []
    try:
        adb(["reverse", "tcp:%d" % port, "tcp:%d" % port], serial=serial)
        url = "http://localhost:%d/xr" % port + ("?c=" + code.upper() if code else "")
        # One string for the headset's shell, with the address quoted there (it holds a "?").
        adb(["shell", "am start -a android.intent.action.VIEW -d '%s' %s" % (url, BROWSER)], serial=serial)
        print("已在头显的浏览器中打开 %s" % url)
        print("请戴上头显，按“进入 VR”。正在记录帧率（每 10 秒显示一次）；这一轮结束、导出之后，在这里按 Ctrl+C。")
        logcat = subprocess.Popen([adb_path(), "-s", serial, "logcat", "-T", "1", "-v", "time", "-s", "VrApi:I"],
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **TEXT)
        start = time.time()
        for line in logcat.stdout:
            match = FPS.search(line)
            if match:
                samples.append((round(time.time() - start, 1), int(match.group(1)), int(match.group(2))))
                if len(samples) % 10 == 1:
                    print("  帧率 %s/%s" % match.groups(), flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        if logcat:
            logcat.terminate()
        adb(["reverse", "--remove", "tcp:%d" % port], serial=serial, check=False)
        if server:
            server.terminate()
        if logcat:                       # only once the round was really under way
            summarise(samples)


def pull(take_all, serial):
    serial = headset(serial)
    listing = adb(["shell", "ls -t %s" % DOWNLOADS], serial=serial, check=False).stdout.splitlines()
    names = [n.strip() for n in listing if EXPORT.match(n.strip())]
    if not names:
        die("头显的下载文件夹里没有 volta-xr-demo-*.json。请在离开 VR 后的页面上按“导出”，然后重试。")
    OUT.mkdir(parents=True, exist_ok=True)
    pulled = []
    for name in names if take_all else names[:1]:
        target = OUT / name
        adb(["pull", "%s/%s" % (DOWNLOADS, name), str(target)], serial=serial)
        pulled.append(target)
        print("已取回 %s" % target.relative_to(ROOT))
    node = shutil.which("node")
    if not node:
        die("检查记录需要 Node.js。安装后运行：node scripts/check-record.mjs " + " ".join(str(p) for p in pulled))
    sys.exit(subprocess.run([node, str(ROOT / "scripts" / "check-record.mjs")] + [str(p) for p in pulled]).returncode)


def main():
    parser = argparse.ArgumentParser(description="VOLTA：在 USB 连接的 Meta Quest 3 上做一轮试点（电脑这一侧）")
    parser.add_argument("--serial", help="连接了多台设备时，指定头显的序列号")
    sub = parser.add_subparsers(dest="command", required=True)
    o = sub.add_parser("open", help="启动本机服务，在头显中打开 VR 页，并记录帧率")
    o.add_argument("code", nargs="?", help="条件码，例如 7VD；不填则由页面随机分配")
    o.add_argument("--port", type=int, default=8765)
    p = sub.add_parser("pull", help="从头显取回最新的导出记录并检查")
    p.add_argument("--all", action="store_true", help="取回下载文件夹里所有的 VR 导出记录")
    args = parser.parse_args()
    if args.command == "open":
        open_page(args.code, args.port, args.serial)
    else:
        pull(args.all, args.serial)


if __name__ == "__main__":
    main()
