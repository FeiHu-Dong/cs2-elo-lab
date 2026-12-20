#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PWA 观将台 · 自动采集脚本（PC 通过 ADB 控制已连接的 Android 手机）

工作方式：
  1. 你手动在手机上打开「完美世界电竞 / PWA 观将台 → 队员对比」页面（即图 1）。
  2. 在电脑上运行本脚本（或双击 start_collect.bat）。
  3. 脚本通过 ADB 依次点击 10 名选手的昵称 → 进入个人主页（完美平台页签）→
     读取 完美战力 / Rating Pro / WE / 爆头率 / 胜率 / ADR / 赛季场次 / 火力 / 标签 →
     返回 → 下一位。
  4. 采集完成后输出 JSON，并自动打开 ELO LAB 实时页，把 10 名选手填入「双方选手数据」。

说明：
  - 只读取观将台与个人主页上公开展示的数据，不修改游戏、不读取游戏内存。
  - 仅采集当前对局的 10 名选手；每次操作之间有间隔，避免高频操作。
  - 需要手机已开启 USB 调试并授权本电脑（你正在使用的 PhoneMirror 已满足）。
"""
import argparse
import base64
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
WORKSPACE = os.path.dirname(ROOT)
DEFAULT_APP = os.path.join(WORKSPACE, "cs2-elo-lab", "index.html")
OUTPUT_DIR = os.path.join(ROOT, "output")

ROW_PATTERN = re.compile(
    r"(?P<name>.+?)\s+(?P<kda>\d+/\d+/\d+)\s+(?P<wld>\d+/\d+/\d+)\s+胜负平\s+"
    r"(?P<rating>\d+(?:\.\d+)?)\s+Rating Pro\s+(?P<we>\d+(?:\.\d+)?)\s+WE"
)
BOUNDS_PATTERN = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")


def find_adb():
    """按优先级寻找 adb：环境变量 ADB_PATH → PATH → PhoneMirror 自带 scrcpy → 常见路径。"""
    cands = []
    if os.environ.get("ADB_PATH"):
        cands.append(os.environ["ADB_PATH"])
    w = shutil.which("adb")
    if w:
        cands.append(w)
    local = os.environ.get("LOCALAPPDATA", "")
    if local:
        cands += sorted(glob.glob(os.path.join(local, "Programs", "PhoneMirror", "engine", "scrcpy-win64*", "adb.exe")), reverse=True)
        cands += sorted(glob.glob(os.path.join(local, "Android", "Sdk", "platform-tools", "adb.exe")), reverse=True)
    for base in (r"C:\platform-tools\adb.exe", r"C:\adb\adb.exe", r"C:\Android\platform-tools\adb.exe"):
        cands.append(base)
    for c in cands:
        if c and os.path.isfile(c):
            return c
    raise RuntimeError("未找到 adb.exe：请安装 platform-tools，或设置环境变量 ADB_PATH 指向 adb.exe")


class PwaCollector:
    def __init__(self, adb, serial=None, verbose=True):
        self.adb = adb
        self.serial = serial
        self.verbose = verbose
        self.base = [adb] + (["-s", serial] if serial else [])
        self.dump_remote = "/sdcard/elolab_ui.xml"

    # ---------------------------------------------------------------- ADB
    def _run(self, args, timeout=20):
        p = subprocess.run(self.base + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
        return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")

    def shell(self, cmd, timeout=20):
        code, out, err = self._run(["shell", cmd], timeout=timeout)
        return out if code == 0 else (out + "\n" + err)

    def exec_out(self, args, timeout=20):
        code, out, _ = self._run(args, timeout=timeout)
        return code, out

    def tap(self, x, y):
        self.shell("input tap %d %d" % (int(x), int(y)))

    def back(self):
        self.shell("input keyevent 4")

    def focus(self):
        out = self.shell("dumpsys window | grep -E 'mCurrentFocus' | head -1")
        m = re.search(r"mCurrentFocus=Window\{[^}]*\s+([^\s}]+)", out)
        return m.group(1) if m else out.strip()

    def device_model(self):
        return self.shell("getprop ro.product.model").strip()

    # ---------------------------------------------------------------- UI dump
    def dump_xml(self, retries=3):
        """优先用 `exec-out uiautomator dump /dev/tty` 直接读 XML（比写文件再 cat 快一点）。"""
        last_err = None
        for _ in range(retries):
            try:
                code, out = self.exec_out(["exec-out", "uiautomator", "dump", "/dev/tty"])
                m = re.search(r"(<\?xml.*?</hierarchy>)", out, re.S)
                if m:
                    return ET.fromstring(m.group(1).encode("utf-8"))
                last_err = "no xml in tty output"
            except Exception as exc:  # noqa: BLE001
                last_err = str(exc)
            time.sleep(0.3)
        # 兜底：写文件再读
        for _ in range(2):
            try:
                self.shell("uiautomator dump %s >/dev/null 2>&1" % self.dump_remote)
                code, out = self.exec_out(["exec-out", "cat", self.dump_remote])
                if code == 0 and out.strip().startswith("<?xml"):
                    return ET.fromstring(out.encode("utf-8"))
            except Exception as exc:  # noqa: BLE001
                last_err = str(exc)
            time.sleep(0.3)
        raise RuntimeError("uiautomator dump 失败：%s" % last_err)

    def wait_focus(self, needle, timeout=3.0, poll=0.25):
        end = time.time() + timeout
        while time.time() < end:
            if needle in self.focus():
                return True
            time.sleep(poll)
        return False

    def read_profile_fast(self, retries=3):
        for _ in range(retries):
            try:
                prof = self.parse_profile(self.dump_xml())
                if prof and prof.get("name"):
                    return prof
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.7)
        return None

    @staticmethod
    def node_texts(root):
        return [n.get("text", "") for n in root.iter("node") if n.get("text")]

    # ---------------------------------------------------------------- 观将台
    @staticmethod
    def parse_rows(root):
        rows = []
        for n in root.iter("node"):
            if n.get("clickable") != "true":
                continue
            text = n.get("text", "")
            if "胜负平" not in text or "Rating Pro" not in text:
                continue
            m = BOUNDS_PATTERN.search(n.get("bounds", ""))
            if not m:
                continue
            left, top, right, bottom = map(int, m.groups())
            players = []
            for pm in ROW_PATTERN.finditer(text):
                players.append({
                    "name": pm.group("name").strip(),
                    "kda": pm.group("kda"),
                    "wld": pm.group("wld"),
                    "rating": float(pm.group("rating")),
                    "we": float(pm.group("we")),
                    "raw": pm.group(0),
                })
            if len(players) >= 2:
                rows.append({"bounds": (left, top, right, bottom), "text": text, "players": players[:2]})
        rows.sort(key=lambda r: r["bounds"][1])
        return rows

    def read_arena(self, timeout=8.0, poll=0.6):
        end = time.time() + timeout
        last = []
        while time.time() < end:
            try:
                root = self.dump_xml()
                rows = self.parse_rows(root)
                if rows:
                    last = rows
                if len(rows) >= 5:
                    return rows
            except Exception as exc:  # noqa: BLE001
                last = last or []
                if self.verbose:
                    print("  [warn] 读取观将台失败，重试：%s" % exc)
            time.sleep(poll)
        if last:
            print("  [warn] 只识别到 %d 行选手（正常应为 5 行），继续按已识别行采集" % len(last))
        return last

    # ---------------------------------------------------------------- 个人主页
    @staticmethod
    def parse_profile(root):
        texts = PwaCollector.node_texts(root)
        if "完美平台" not in texts:
            return None
        i_tab = texts.index("完美平台")
        name = texts[i_tab + 1] if i_tab + 1 < len(texts) else ""
        # 找到 Rating 标签（Rating / Rating Pro / Rating PRO）
        i_rating = None
        for i, t in enumerate(texts):
            if t.strip().lower() in ("rating", "rating pro", "ratingpro") and i > 0:
                try:
                    float(texts[i - 1].replace("%", ""))
                    i_rating = i
                    break
                except ValueError:
                    continue
        if i_rating is None or i_rating < 2:
            return None

        def num_after_label(label):
            for i, t in enumerate(texts):
                if t == label and i + 1 < len(texts):
                    try:
                        return float(texts[i + 1].replace("%", ""))
                    except ValueError:
                        return None
            return None

        def num_before_label(label):
            for i, t in enumerate(texts):
                if t == label and i > 0:
                    try:
                        return float(texts[i - 1].replace("%", ""))
                    except ValueError:
                        return None
            return None

        def str_before_label(label):
            for i, t in enumerate(texts):
                if t == label and i > 0:
                    return texts[i - 1]
            return None

        def pct_before_label(label):
            v = str_before_label(label)
            if v is None:
                return None
            try:
                return float(str(v).replace("%", ""))
            except ValueError:
                return None

        try:
            rating = float(texts[i_rating - 1])
        except ValueError:
            return None
        score = None
        try:
            score = float(texts[i_rating - 2])
        except (ValueError, IndexError):
            pass

        # 标签：火力值后面的若干组 [等级, '级', 名称]
        tags = []
        for i, t in enumerate(texts):
            if t == "火力":
                j = i + 2
                while j + 1 < len(texts) and texts[j + 1] == "级":
                    if j + 2 < len(texts):
                        tags.append("%s级%s" % (texts[j], texts[j + 2]))
                    j += 3
                break

        return {
            "name": name,
            "score": score,                       # 完美战力（如 2104）
            "rating": rating,                     # 赛季 Rating Pro
            "we": num_before_label("WE"),
            "hs": pct_before_label("爆头率"),
            "winRate": pct_before_label("胜率"),
            "adr": num_before_label("ADR"),
            "matches": num_before_label("赛季场次"),
            "fire": num_after_label("火力"),
            "tags": tags,
        }

    def read_profile(self, timeout=7.0, poll=0.5):
        end = time.time() + timeout
        while time.time() < end:
            foc = self.focus()
            if "PersonalDataCenterActivity" in foc:
                try:
                    root = self.dump_xml()
                    prof = self.parse_profile(root)
                    if prof and prof.get("name"):
                        return prof
                except Exception:  # noqa: BLE001
                    pass
            time.sleep(poll)
        return None

    # ---------------------------------------------------------------- 采集主流程
    def tap_name(self, row, side):
        """点昵称而不是头像：头像/整行会触发展开面板；昵称才会进个人主页。
        左侧昵称左对齐（头像右边约 4% 行宽处），右侧昵称右对齐（头像左边约 16% 行宽处）。"""
        left, top, right, bottom = row["bounds"]
        w = right - left
        x = left + int(w * 0.21) if side == "us" else right - int(w * 0.16)
        y = top + int(w * 0.107)  # 实测：998 宽的行，昵称中心距行顶约 107px
        self.tap(x, y)
        return x, y

    def scroll_down(self):
        self.shell("input swipe 540 2000 540 1000 300")

    def scroll_up(self):
        self.shell("input swipe 540 1100 540 2100 300")

    def find_target_row(self, name, side, attempts=5):
        """按选手名找到当前可见的行；不在屏幕内时向下滚动。"""
        idx = 0 if side == "us" else 1
        for attempt in range(attempts):
            rows = self.read_arena(timeout=3.0)
            for r in rows:
                if r["players"][idx]["name"] == name:
                    return r
            self.scroll_down()
            time.sleep(0.7)
        return None

    def discover_targets(self):
        """从上到下读取 5 行 × 2 名选手；屏幕放不下时滚动补全。"""
        self.scroll_up()
        time.sleep(0.5)
        targets, seen = [], set()
        for _ in range(5):
            rows = self.read_arena(timeout=3.5)
            for r in rows:
                for idx, side in ((0, "us"), (1, "them")):
                    p = r["players"][idx]
                    key = (side, p["name"])
                    if key not in seen:
                        seen.add(key)
                        targets.append({"side": side, "name": p["name"], "arena": p})
            if len(targets) >= 10:
                break
            self.scroll_down()
            time.sleep(0.8)
        self.scroll_up()
        time.sleep(0.5)
        return targets[:10]

    def collect(self, delay=0.4):
        foc = self.focus()
        if "PersonalDataCenterActivity" in foc:
            self.back()
            time.sleep(1.0)
        # 先确认当前确实在观将台，避免在别的页面上乱滑/乱点
        rows = self.read_arena(timeout=5.0)
        if not rows:
            texts = self.node_texts(self.dump_xml())[:12]
            raise RuntimeError(
                "没有识别到观将台「队员对比」的选手行。请先在手机上打开：完美世界电竞 → 完美平台 → 观将台 → 队员对比（即图 1 的界面），然后重新点「开始自动采集」。\n"
                "当前前台：%s\n当前页面文本：%s" % (self.focus(), texts)
            )
        # 首屏 5 行时直接缓存每行坐标：个人主页返回后布局不变，省掉每人一次 6 秒的 UI dump
        targets = []
        for row in rows:
            for idx, side in ((0, "us"), (1, "them")):
                targets.append({"row": row, "side": side, "name": row["players"][idx]["name"], "arena": row["players"][idx]})
        cached_rows = len(targets) >= 10
        if not cached_rows:
            targets = self.discover_targets()
        if not targets:
            raise RuntimeError("观将台页面上没有识别到选手，请确认停留在「队员对比」标签。")
        print("识别到 %d 名选手，开始逐个打开个人主页采集…" % len(targets))
        collected = []
        total = len(targets)
        for i, target in enumerate(targets, 1):
            side, name = target["side"], target["name"]
            print("  [%2d/%d] %s · %s" % (i, total, "我方" if side == "us" else "对方", name))
            prof = None
            row = target.get("row") if cached_rows else None
            if row is None:
                row = self.find_target_row(name, side)
            if row is None:
                print("    [warn] 屏幕内找不到该选手行，跳过")
                collected.append({"side": side, "slot": i, "arena": target["arena"], "profile": None})
                continue
            for attempt in range(2):
                self.tap_name(row, side)
                entered = self.wait_focus("PersonalDataCenterActivity", timeout=4.0)
                if entered:
                    time.sleep(0.3)
                    prof = self.read_profile_fast(retries=3)
                    if prof:
                        break
                else:
                    f = self.focus()
                    if "PersonalDataCenterActivity" in f:
                        time.sleep(0.3)
                        prof = self.read_profile_fast(retries=2)
                        if prof:
                            break
                        continue
                    if "PWSysWebActivity" not in f:
                        break
                    # 还在观将台：可能点到了头像触发展开，或页面滚动导致坐标失效；按名字重新定位后再点
                    time.sleep(0.3)
                    row = self.find_target_row(name, side, attempts=2)
                    if row is None:
                        break
            if prof is None:
                print("    [warn] 未能打开/解析个人主页，仅保留观将台数据")
            else:
                if prof.get("name") and prof["name"] != name:
                    print("    [warn] 主页昵称(%s)与观将台(%s)不一致，仍按主页记录" % (prof["name"], name))
                print("         战力 %s · Rating %.2f · WE %s · ADR %s · 爆头 %s%% · 胜率 %s%% · 火力 %s · %s" % (
                    ("%g" % prof["score"]) if prof.get("score") is not None else "--",
                    prof.get("rating") or 0,
                    ("%g" % prof["we"]) if prof.get("we") is not None else "--",
                    ("%g" % prof["adr"]) if prof.get("adr") is not None else "--",
                    ("%g" % prof["hs"]) if prof.get("hs") is not None else "--",
                    ("%g" % prof["winRate"]) if prof.get("winRate") is not None else "--",
                    ("%g" % prof["fire"]) if prof.get("fire") is not None else "--",
                    " ".join(prof.get("tags") or []),
                ))
            collected.append({"side": side, "slot": i, "arena": target["arena"], "profile": prof})
            if "PersonalDataCenterActivity" in self.focus():
                self.back()
                self.wait_focus("PWSysWebActivity", timeout=2.0)
            time.sleep(delay)
        return {
            "app": "PWA Live Collector",
            "version": 1,
            "collectedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
            "device": self.device_model(),
            "players": collected,
        }


# ---------------------------------------------------------------- 输出与 ELO LAB 衔接
def parse_kda(kda):
    try:
        k, d, a = [int(x) for x in kda.split("/")]
        return k, d, a
    except Exception:  # noqa: BLE001
        return None, None, None


def build_roster(result):
    us, them = [], []
    for p in result.get("players", []):
        a = p.get("arena") or {}
        pr = p.get("profile") or {}
        k, d, _ = parse_kda(a.get("kda", ""))
        extra = None
        if pr:
            extra = {
                "we": pr.get("we"), "hs": pr.get("hs"), "winRate": pr.get("winRate"),
                "seasonRating": pr.get("rating"), "matches": pr.get("matches"),
                "fire": pr.get("fire"), "tags": pr.get("tags") or [],
                "arenaWe": a.get("we"), "wld": a.get("wld"), "kda": a.get("kda"),
            }
        item = {
            "name": a.get("name") or pr.get("name") or "",
            "elo": pr.get("score"),          # 完美战力（用于赛前基准）
            "rating": a.get("rating"),       # 观将台 Rating Pro（本局/近期）
            "adr": pr.get("adr"),            # 赛季 ADR
            "kills": k,
            "deaths": d,
            "extra": extra,
        }
        (us if p.get("side") == "us" else them).append(item)
    while len(us) < 5:
        us.append({"name": "", "elo": None, "rating": 1.0, "adr": None, "kills": None, "deaths": None})
    while len(them) < 5:
        them.append({"name": "", "elo": None, "rating": 1.0, "adr": None, "kills": None, "deaths": None})
    return {"us": us[:5], "them": them[:5]}


def roster_to_hash(roster):
    raw = json.dumps(roster, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def open_in_elolab(roster, app_path):
    if not app_path or not os.path.isfile(app_path):
        print("未找到 ELO LAB 页面：%s" % app_path)
        return None
    url = "file:///" + urllib.parse.quote(os.path.abspath(app_path).replace("\\", "/")) + "#roster=" + roster_to_hash(roster)
    print("ELO LAB 链接长度：%d 字符" % len(url))
    try:
        os.startfile(url)  # noqa: S606  (Windows)
    except Exception as exc:  # noqa: BLE001
        print("自动打开浏览器失败（可手动打开 ELO LAB 后导入 JSON）：%s" % exc)
    return url


def collect_once(adb=None, serial=None, delay=0.4, verbose=True):
    """执行一次完整采集，保存原始/名单 JSON，返回 {result, roster, collected_path, roster_path, profile_count, elapsed}。"""
    adb = adb or find_adb()
    col = PwaCollector(adb, serial, verbose=verbose)
    t0 = time.time()
    result = col.collect(delay=max(0.3, delay))
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_path = os.path.join(OUTPUT_DIR, "collected-%s.json" % stamp)
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
    roster = build_roster(result)
    roster_path = os.path.join(OUTPUT_DIR, "roster-%s.json" % stamp)
    with open(roster_path, "w", encoding="utf-8") as fh:
        json.dump(roster, fh, ensure_ascii=False, indent=2)
    profile_count = sum(1 for p in result["players"] if p.get("profile"))
    return {
        "result": result, "roster": roster,
        "collected_path": out_path, "roster_path": roster_path,
        "profile_count": profile_count, "elapsed": time.time() - t0, "adb": adb,
    }


def main():
    parser = argparse.ArgumentParser(description="PWA 观将台 自动采集 → ELO LAB 实时胜率")
    parser.add_argument("--adb", default=None, help="adb.exe 路径（默认自动查找）")
    parser.add_argument("--serial", default=None, help="设备序列号（多台设备时使用）")
    parser.add_argument("--app", default=DEFAULT_APP, help="ELO LAB 的 index.html 路径")
    parser.add_argument("--no-open", action="store_true", help="只采集并保存 JSON，不自动打开 ELO LAB")
    parser.add_argument("--delay", type=float, default=0.4, help="每次返回后的间隔秒数（默认 0.4）")
    args = parser.parse_args()

    try:
        res = collect_once(adb=args.adb, serial=args.serial, delay=args.delay)
    except Exception as exc:  # noqa: BLE001
        print("\n采集失败：%s" % exc)
        sys.exit(2)

    result = res["result"]
    print("\n采集完成：%d 名选手，成功读取个人主页 %d 名，用时 %.1f 秒" % (len(result["players"]), res["profile_count"], res["elapsed"]))
    print("原始数据：%s" % res["collected_path"])
    print("名单数据：%s" % res["roster_path"])
    if not args.no_open:
        open_in_elolab(res["roster"], args.app)
        print("已把采集结果发送到 ELO LAB 实时页。")


if __name__ == "__main__":
    main()
