#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""战绩历史采集辅助工具：ADB 读写、UI dump、文本/坐标提取。"""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ADB = os.environ.get("ADB_PATH") or r"C:\android-sdk\platform-tools\adb.exe"
SERIAL = os.environ.get("ADB_SERIAL", "FYFEW45XVW59LF7T")
BASE = [ADB, "-s", SERIAL]
BOUNDS = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")


def run(args, timeout=25, binary=False):
    p = subprocess.run(BASE + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if binary:
        return p.returncode, p.stdout
    return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")


def sh(cmd, timeout=25):
    code, out, err = run(["shell", cmd], timeout=timeout)
    return out if code == 0 else (out + "\n" + err)


def tap(x, y, wait=0.0):
    sh("input tap %d %d" % (int(x), int(y)))
    if wait:
        time.sleep(wait)


def swipe(x1, y1, x2, y2, ms=350, wait=0.0):
    sh("input swipe %d %d %d %d %d" % (int(x1), int(y1), int(x2), int(y2), int(ms)))
    if wait:
        time.sleep(wait)


def back(wait=0.0):
    sh("input keyevent 4")
    if wait:
        time.sleep(wait)


def focus():
    out = sh("dumpsys window | grep -E 'mCurrentFocus' | head -1")
    m = re.search(r"mCurrentFocus=Window\{[^}]*\s+([^\s}]+)", out)
    return m.group(1) if m else out.strip()


def dump(retries=3):
    last = None
    for _ in range(retries):
        try:
            code, out = run(["exec-out", "uiautomator", "dump", "/dev/tty"], timeout=30)
            m = re.search(r"(<\?xml.*?</hierarchy>)", out, re.S)
            if m:
                return ET.fromstring(m.group(1).encode("utf-8"))
            last = "tty len=%d" % len(out)
        except Exception as exc:  # noqa: BLE001
            last = str(exc)
        try:
            sh("uiautomator dump /sdcard/elolab_ui.xml >/dev/null 2>&1")
            code, out, _ = run(["shell", "cat /sdcard/elolab_ui.xml"], timeout=30)
            m = re.search(r"(<\?xml.*?</hierarchy>)", out, re.S)
            if m:
                return ET.fromstring(m.group(1).encode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            last = str(exc)
        time.sleep(0.4)
    raise RuntimeError("dump failed: %s" % last)


def nodes(root):
    out = []
    for n in root.iter("node"):
        t = n.get("text", "")
        d = n.get("content-desc", "")
        if not t and not d:
            continue
        m = BOUNDS.search(n.get("bounds", ""))
        b = tuple(map(int, m.groups())) if m else (0, 0, 0, 0)
        out.append({"text": t, "desc": d, "cls": n.get("class", ""), "bounds": b,
                    "clickable": n.get("clickable") == "true", "id": n.get("resource-id", "")})
    return out


def dump_texts(show_bounds=True):
    root = dump()
    ns = nodes(root)
    for i, n in enumerate(ns):
        label = n["text"] or ("[desc] " + n["desc"])
        if show_bounds:
            print("%3d %-70s %s %s" % (i, label.replace("\n", "\\n")[:70], n["bounds"], "C" if n["clickable"] else ""))
        else:
            print(label)
    return ns


def screenshot(path):
    code, data = run(["exec-out", "screencap", "-p"], binary=True)
    with open(path, "wb") as fh:
        fh.write(data)
    return path


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "texts"
    if cmd == "texts":
        print("focus:", focus())
        dump_texts()
    elif cmd == "tap":
        tap(int(sys.argv[2]), int(sys.argv[3]))
    elif cmd == "shot":
        print(screenshot(sys.argv[2] if len(sys.argv) > 2 else "history/cur.png"))
    elif cmd == "focus":
        print(focus())
