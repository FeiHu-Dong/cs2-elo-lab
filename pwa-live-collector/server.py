#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PWA 观将台 · 自动采集本地服务（ELO LAB + ADB 自动点击）

用法：
  双击 start_collect.bat，或在本目录执行：python server.py
  浏览器会自动打开 http://127.0.0.1:8766/ 的 ELO LAB。
  在 ELO LAB 的「实时胜率」页点击「开始自动采集」即可。

接口：
  GET  /api/ping     检查 adb 与已连接设备
  POST /api/collect  执行一次采集（约 40–70 秒），返回 roster 名单
"""
import argparse
import json
import os
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(os.path.dirname(ROOT), "cs2-elo-lab")
sys.path.insert(0, ROOT)
import collect  # noqa: E402

LOCK = threading.Lock()


def adb_devices(adb):
    try:
        p = subprocess.run([adb, "devices"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
        lines = p.stdout.decode("utf-8", "replace").splitlines()[1:]
        return [ln.split("\t")[0].strip() for ln in lines if "\tdevice" in ln]
    except Exception:  # noqa: BLE001
        return []


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def log_message(self, fmt, *args):  # 降低噪音：只打印 API 调用
        if "/api/" in (self.path or ""):
            sys.stdout.write("[api] " + (fmt % args) + "\n")
            sys.stdout.flush()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def _json(self, code, obj):
        try:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass  # 浏览器已关闭（例如用户刷新/关闭页面），忽略

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/ping":
            try:
                adb = collect.find_adb()
                devs = adb_devices(adb)
                self._json(200, {"ok": True, "adb": adb, "devices": devs})
            except Exception as exc:  # noqa: BLE001
                self._json(200, {"ok": False, "error": str(exc)})
            return
        if path == "/api/collect":
            self._json(405, {"ok": False, "error": "请使用 POST"})
            return
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?")[0]
        # 读掉请求体，避免连接复用问题
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                self.rfile.read(length)
        except Exception:  # noqa: BLE001
            pass
        if path != "/api/collect":
            self._json(404, {"ok": False, "error": "未知接口"})
            return
        if not LOCK.acquire(blocking=False):
            self._json(409, {"ok": False, "error": "已有采集任务正在进行，请稍候"})
            return
        try:
            print("[collect] 开始采集…（请保持手机停留在观将台·队员对比页面）")
            sys.stdout.flush()
            res = collect.collect_once(delay=0.35, verbose=False)
            result = res["result"]
            print("[collect] 完成：%d 名选手，主页 %d 名，用时 %.1f 秒" % (len(result["players"]), res["profile_count"], res["elapsed"]))
            sys.stdout.flush()
            self._json(200, {
                "ok": True,
                "roster": res["roster"],
                "collectedCount": len(result["players"]),
                "profileCount": res["profile_count"],
                "elapsed": round(res["elapsed"], 1),
                "collectedAt": result.get("collectedAt"),
                "collectedPath": res["collected_path"],
                "rosterPath": res["roster_path"],
            })
        except Exception as exc:  # noqa: BLE001
            print("[collect] 失败：%s" % exc)
            sys.stdout.flush()
            self._json(200, {"ok": False, "error": str(exc)})
        finally:
            LOCK.release()


def main():
    parser = argparse.ArgumentParser(description="ELO LAB 自动采集本地服务")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()

    if not os.path.isdir(APP_DIR):
        print("未找到 ELO LAB 目录：%s" % APP_DIR)
        sys.exit(1)

    try:
        adb = collect.find_adb()
        devs = adb_devices(adb)
    except Exception as exc:  # noqa: BLE001
        adb, devs = None, []
        print("[warn] 未找到 adb：%s" % exc)

    server = None
    port = args.port
    for _ in range(20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            port += 1
    if server is None:
        print("没有可用端口")
        sys.exit(1)

    url = "http://127.0.0.1:%d/" % port
    print("=" * 64)
    print("ELO LAB 自动采集服务已启动：%s" % url)
    print("adb：%s" % (adb or "未找到"))
    print("已连接设备：%s" % (", ".join(devs) if devs else "未检测到（请确认手机已连接并开启 USB 调试）"))
    print("-" * 64)
    print("使用步骤：")
    print("  1. 在手机（或投屏窗口）打开：完美世界电竞 → 完美平台 → 观将台 → 队员对比")
    print("  2. 在浏览器打开的 ELO LAB → 实时胜率 → 点击「开始自动采集」")
    print("  3. 采集期间不要操作手机；完成后 10 名选手会自动填入并计算胜率")
    print("  4. 关闭本窗口或按 Ctrl+C 停止服务")
    print("=" * 64)
    sys.stdout.flush()

    if not args.no_open:
        threading.Thread(target=lambda: (time.sleep(0.6), webbrowser.open(url)), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
