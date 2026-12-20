package com.elolab.assist;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * ELO LAB 自动采集无障碍服务（纯手机端，无需电脑）。
 *
 * 流程：检测到完美世界电竞在前台 → 显示「开始采集」悬浮球 → 点击后：
 *   1. 读取观将台「队员对比」5 行 Button 的合并文本，解析双方 10 名选手的 昵称/KDA/胜负平/Rating Pro/WE
 *   2. 逐个点击昵称（整行/头像只会展开地图数据，昵称才会进入 PersonalDataCenterActivity 个人主页）
 *   3. 读取个人主页（完美平台页签）文本：完美战力、赛季 Rating、WE、爆头率、胜率、ADR、赛季场次、火力、标签
 *   4. 返回观将台，继续下一位；10 人完成后组装 roster JSON，启动 MainActivity 并填入 ELO LAB 实时页
 */
public class LiveAssistService extends AccessibilityService {
    private static final String PWA_PKG = "com.pwrd.steam.esports";
    private static final String PROFILE_ACT = "PersonalDataCenterActivity";
    private static final Pattern ROW_PATTERN = Pattern.compile(
            "(.+?)\\s+(\\d+/\\d+/\\d+)\\s+(\\d+/\\d+/\\d+)\\s+胜负平\\s+([\\d.]+)\\s+Rating Pro\\s+([\\d.]+)\\s+WE");

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable syncRunnable = new Runnable() {
        @Override
        public void run() {
            syncBubble();
        }
    };

    private WindowManager wm;
    private TextView bubble;
    private WindowManager.LayoutParams bubbleParams;
    private boolean bubbleAdded = false;
    private volatile boolean collecting = false;
    private volatile String lastClass = "";
    private volatile String lastPkg = "";
    private int screenW, screenH;

    /* ------------------------------------------------------------ 数据模型 */
    static class ArenaPlayer {
        String name = "", kda = "", wld = "";
        double rating = 1.0, we = 0;
        Integer kills = null, deaths = null;
    }

    static class Row {
        int left, top, right, bottom;
        String text = "";
        List<ArenaPlayer> players = new ArrayList<>();
    }

    static class Profile {
        String name = "";
        Double score = null, rating = null, we = null, hs = null, winRate = null, adr = null, matches = null, fire = null;
        List<String> tags = new ArrayList<>();
    }

    static class Collected {
        String side = "us";
        String name = "", kda = "", wld = "";
        Double arenaRating = null, arenaWe = null, score = null, seasonRating = null, pWe = null, hs = null, winRate = null, adr = null, matches = null, fire = null;
        Integer kills = null, deaths = null;
        List<String> tags = new ArrayList<>();
        boolean profileOk = false;
    }

    /* ------------------------------------------------------------ 生命周期 */
    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        DisplayMetrics dm = getResources().getDisplayMetrics();
        screenW = dm.widthPixels;
        screenH = dm.heightPixels;
        main.postDelayed(syncRunnable, 700);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        String pkg = event.getPackageName() == null ? "" : event.getPackageName().toString();
        if (pkg.equals(getPackageName())) {
            // 自己的 Activity/悬浮窗：延迟检查，用于切回本 App 时隐藏悬浮球
            main.removeCallbacks(syncRunnable);
            main.postDelayed(syncRunnable, 250);
            return;
        }
        lastPkg = pkg;
        CharSequence cls = event.getClassName();
        if (cls != null) lastClass = cls.toString();
        main.removeCallbacks(syncRunnable);
        main.postDelayed(syncRunnable, 120);
    }

    @Override
    public void onInterrupt() {
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(syncRunnable);
        hideBubble();
        super.onDestroy();
    }

    /* ------------------------------------------------------------ 悬浮球 */
    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private static int clamp(int v, int lo, int hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    private void createBubble() {
        bubble = new TextView(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#E60E1A2D"));
        bg.setCornerRadius(dp(22));
        bg.setStroke(dp(1.5f), Color.parseColor("#2EE6C5"));
        bubble.setBackground(bg);
        bubble.setTextColor(Color.parseColor("#2EE6C5"));
        bubble.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        bubble.setTypeface(Typeface.DEFAULT_BOLD);
        bubble.setPadding(dp(10), dp(8), dp(10), dp(8));
        bubble.setElevation(dp(8));
        bubble.setText("开始采集");
        bubble.setSingleLine(true);

        bubbleParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT);
        bubbleParams.gravity = Gravity.TOP | Gravity.START;
        // 默认停在屏幕底部居中（第 5 行昵称点击点在 y≈2252，悬浮球在 y≈2315 以下，不遮挡任何点击点），可拖动
        bubbleParams.x = Math.max(0, (screenW - dp(180)) / 2);
        bubbleParams.y = screenH - dp(54);

        bubble.setOnTouchListener(new View.OnTouchListener() {
            float downX, downY;
            int startX, startY;
            boolean moved;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = e.getRawX();
                        downY = e.getRawY();
                        startX = bubbleParams.x;
                        startY = bubbleParams.y;
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX;
                        float dy = e.getRawY() - downY;
                        if (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6)) moved = true;
                        if (moved) {
                            bubbleParams.x = clamp(startX + (int) dx, 0, Math.max(0, screenW - bubble.getWidth()));
                            bubbleParams.y = clamp(startY + (int) dy, 0, Math.max(0, screenH - bubble.getHeight()));
                            try {
                                wm.updateViewLayout(bubble, bubbleParams);
                            } catch (Exception ignored) {
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved) startCollection();
                        return true;
                }
                return false;
            }
        });
    }

    private void showBubble() {
        if (bubbleAdded) return;
        if (bubble == null) createBubble();
        try {
            wm.addView(bubble, bubbleParams);
            bubbleAdded = true;
        } catch (Exception e) {
            bubbleAdded = false;
        }
    }

    private void hideBubble() {
        if (!bubbleAdded) return;
        try {
            wm.removeView(bubble);
        } catch (Exception ignored) {
        }
        bubbleAdded = false;
    }

    private String activeWindowPackage() {
        try {
            List<AccessibilityWindowInfo> wins = getWindows();
            for (AccessibilityWindowInfo w : wins) {
                if (w.isActive()) {
                    AccessibilityNodeInfo r = w.getRoot();
                    if (r != null && r.getPackageName() != null) return r.getPackageName().toString();
                }
            }
        } catch (Exception ignored) {
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        return (root != null && root.getPackageName() != null) ? root.getPackageName().toString() : "";
    }

    private void syncBubble() {
        if (collecting) {
            showBubble();
            return;
        }
        // 用「当前活动窗口」的包名判断，避免被我们自己的悬浮窗干扰
        if (PWA_PKG.equals(activeWindowPackage())) showBubble();
        else hideBubble();
    }

    private void setBubbleText(final String text) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (bubble != null) bubble.setText(text);
            }
        });
    }

    private void toast(final String msg) {
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_LONG).show();
                } catch (Exception ignored) {
                }
            }
        });
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
        }
    }

    /* ------------------------------------------------------------ 采集入口 */
    private void startCollection() {
        if (collecting) return;
        collecting = true;
        setBubbleText("准备采集…");
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    runCollection();
                } catch (Throwable t) {
                    final String msg = (t.getMessage() == null || t.getMessage().isEmpty()) ? t.toString() : t.getMessage();
                    main.post(new Runnable() {
                        @Override
                        public void run() {
                            collecting = false;
                            setBubbleText("开始采集");
                            toast("采集失败：" + msg);
                            syncBubble();
                        }
                    });
                }
            }
        }, "elolab-collect").start();
    }

    private void runCollection() throws Exception {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) throw new Exception("无法读取当前屏幕，请确认无障碍服务已开启");
        String pkg = root.getPackageName() == null ? "" : root.getPackageName().toString();
        if (!PWA_PKG.equals(pkg)) throw new Exception("请先切到完美世界电竞的观将台「队员对比」页面");
        List<Row> rows = readRows(root);
        if (rows.isEmpty()) throw new Exception("没有识别到观将台「队员对比」的选手行，请确认停留在该标签并保持亮屏");

        List<Collected> targets = new ArrayList<>();
        for (Row r : rows) {
            for (int idx = 0; idx < 2 && idx < r.players.size(); idx++) {
                ArenaPlayer p = r.players.get(idx);
                Collected c = new Collected();
                c.side = idx == 0 ? "us" : "them";
                c.name = p.name;
                c.kda = p.kda;
                c.wld = p.wld;
                c.arenaRating = p.rating;
                c.arenaWe = p.we;
                c.kills = p.kills;
                c.deaths = p.deaths;
                targets.add(c);
            }
        }
        if (targets.isEmpty()) throw new Exception("观将台页面上没有解析到选手");

        final int total = targets.size();
        int ok = 0;
        for (int i = 0; i < total; i++) {
            Collected c = targets.get(i);
            setBubbleText("采集中 " + (i + 1) + "/" + total);
            int idx = c.side.equals("us") ? 0 : 1;
            Row row = findRow(c.name, idx, 2500);
            if (row == null) continue;
            Profile prof = openProfile(row, c.side, c.name);
            if (prof != null) {
                applyProfile(c, prof);
                ok++;
            }
            // 返回观将台
            if (isProfileOpen()) {
                performGlobalAction(GLOBAL_ACTION_BACK);
                waitForArena(3000);
            }
            sleep(420);
        }

        JSONObject roster = buildRoster(targets);
        try {
            File f = new File(getFilesDir(), "roster-last.json");
            FileOutputStream fos = new FileOutputStream(f);
            fos.write(roster.toString(2).getBytes(StandardCharsets.UTF_8));
            fos.close();
        } catch (Exception ignored) {
        }
        final String hash = Base64.encodeToString(roster.toString().getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        final int okCount = ok;
        main.post(new Runnable() {
            @Override
            public void run() {
                collecting = false;
                hideBubble();
                try {
                    Intent in = new Intent(LiveAssistService.this, MainActivity.class);
                    in.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                    in.putExtra("roster_hash", hash);
                    startActivity(in);
                } catch (Exception e) {
                    toast("打开分析页失败：" + e.getMessage());
                }
                if (okCount < total) {
                    Toast.makeText(getApplicationContext(), "已采集 " + total + " 人，其中 " + okCount + " 人读到个人主页；缺失项可手动补", Toast.LENGTH_LONG).show();
                }
            }
        });
    }

    /* ------------------------------------------------------------ 观将台解析 */
    private List<Row> readRows(AccessibilityNodeInfo root) {
        List<Row> rows = new ArrayList<>();
        if (root != null) collectRowNodes(root, rows);
        Collections.sort(rows, new Comparator<Row>() {
            @Override
            public int compare(Row a, Row b) {
                return Integer.compare(a.top, b.top);
            }
        });
        return rows;
    }

    private void collectRowNodes(AccessibilityNodeInfo node, List<Row> rows) {
        if (node == null) return;
        CharSequence txt = node.getText();
        if (txt != null) {
            String s = txt.toString();
            if (s.contains("胜负平") && s.contains("Rating Pro")) {
                Row row = parseRow(s, node);
                if (row != null) rows.add(row);
                return;
            }
        }
        int n = node.getChildCount();
        for (int i = 0; i < n; i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c != null) collectRowNodes(c, rows);
        }
    }

    private Row parseRow(String text, AccessibilityNodeInfo node) {
        Matcher m = ROW_PATTERN.matcher(text);
        List<ArenaPlayer> ps = new ArrayList<>();
        while (m.find() && ps.size() < 2) {
            ArenaPlayer p = new ArenaPlayer();
            p.name = m.group(1).trim();
            p.kda = m.group(2);
            p.wld = m.group(3);
            try {
                p.rating = Double.parseDouble(m.group(4));
                p.we = Double.parseDouble(m.group(5));
            } catch (Exception ignored) {
            }
            try {
                String[] kd = p.kda.split("/");
                p.kills = Integer.parseInt(kd[0]);
                p.deaths = Integer.parseInt(kd[1]);
            } catch (Exception ignored) {
            }
            ps.add(p);
        }
        if (ps.size() < 2) return null;
        Rect r = new Rect();
        node.getBoundsInScreen(r);
        Row row = new Row();
        row.left = r.left;
        row.top = r.top;
        row.right = r.right;
        row.bottom = r.bottom;
        row.text = text;
        row.players = ps;
        return row;
    }

    private Row findRow(String name, int idx, long timeoutMs) {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            List<Row> rows = readRows(getRootInActiveWindow());
            for (Row r : rows) {
                if (idx < r.players.size() && name.equals(r.players.get(idx).name)) return r;
            }
            sleep(150);
        }
        return null;
    }

    private void waitForArena(long timeoutMs) {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            if (!readRows(getRootInActiveWindow()).isEmpty()) return;
            sleep(150);
        }
    }

    /* ------------------------------------------------------------ 点击与个人主页 */
    private void tapName(Row row, String side) {
        int w = row.right - row.left;
        int x = side.equals("us") ? row.left + (int) (w * 0.21) : row.right - (int) (w * 0.16);
        int y = row.top + (int) (w * 0.107);
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription.StrokeDescription stroke = new GestureDescription.StrokeDescription(path, 0, 60);
        GestureDescription desc = new GestureDescription.Builder().addStroke(stroke).build();
        dispatchGesture(desc, null, null);
        sleep(160);
    }

    private boolean isProfileOpen() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root != null) {
            List<String> texts = new ArrayList<>();
            collectTexts(root, texts);
            if (texts.contains("完美平台") && texts.contains("更多数据")) return true;
            if (!readRows(root).isEmpty()) return false;
        }
        return lastClass.contains(PROFILE_ACT);
    }

    private boolean waitForProfile(long timeoutMs) {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            if (lastClass.contains(PROFILE_ACT)) return true;
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null) {
                List<String> texts = new ArrayList<>();
                collectTexts(root, texts);
                if (texts.contains("完美平台") && texts.contains("更多数据")) return true;
            }
            sleep(120);
        }
        return false;
    }

    private Profile openProfile(Row row, String side, String expected) {
        for (int attempt = 0; attempt < 2; attempt++) {
            tapName(row, side);
            if (waitForProfile(4000)) {
                Profile p = readProfile(3000);
                if (p != null) return p;
            }
            // 没进主页：如果仍在观将台（比如点到了头像触发展开），按名字重新定位后再试一次
            int idx = side.equals("us") ? 0 : 1;
            Row fresh = findRow(expected, idx, 700);
            if (fresh != null) row = fresh;
            else break;
        }
        return null;
    }

    private void collectTexts(AccessibilityNodeInfo node, List<String> out) {
        if (node == null || out.size() > 500) return;
        CharSequence t = node.getText();
        if (t != null) {
            String s = t.toString();
            if (!s.isEmpty()) out.add(s);
        }
        int n = node.getChildCount();
        for (int i = 0; i < n; i++) {
            AccessibilityNodeInfo c = node.getChild(i);
            if (c != null) collectTexts(c, out);
        }
    }

    private static Double parseNum(String s) {
        if (s == null) return null;
        try {
            return Double.parseDouble(s.trim().replace("%", "").replace("＋", "+").replace("−", "-"));
        } catch (Exception e) {
            return null;
        }
    }

    private static Double numBefore(List<String> texts, String label) {
        for (int i = 0; i < texts.size(); i++) {
            if (label.equals(texts.get(i)) && i > 0) return parseNum(texts.get(i - 1));
        }
        return null;
    }

    private static Double numAfter(List<String> texts, String label) {
        for (int i = 0; i < texts.size(); i++) {
            if (label.equals(texts.get(i)) && i + 1 < texts.size()) return parseNum(texts.get(i + 1));
        }
        return null;
    }

    private Profile parseProfile(List<String> texts) {
        int iTab = texts.indexOf("完美平台");
        if (iTab < 0 || iTab + 1 >= texts.size()) return null;
        Profile p = new Profile();
        p.name = texts.get(iTab + 1).trim();

        int iRating = -1;
        for (int i = 0; i < texts.size(); i++) {
            String t = texts.get(i).trim().toLowerCase();
            if ((t.equals("rating") || t.equals("rating pro") || t.equals("ratingpro")) && i > 0) {
                if (parseNum(texts.get(i - 1)) != null) {
                    iRating = i;
                    break;
                }
            }
        }
        if (iRating < 0) return null;
        p.rating = parseNum(texts.get(iRating - 1));
        if (iRating >= 2) p.score = parseNum(texts.get(iRating - 2));
        p.we = numBefore(texts, "WE");
        p.hs = numBefore(texts, "爆头率");
        p.winRate = numBefore(texts, "胜率");
        p.adr = numBefore(texts, "ADR");
        p.matches = numBefore(texts, "赛季场次");
        p.fire = numAfter(texts, "火力");
        for (int i = 0; i < texts.size(); i++) {
            if ("火力".equals(texts.get(i))) {
                int j = i + 2;
                while (j + 1 < texts.size() && "级".equals(texts.get(j + 1))) {
                    if (j + 2 < texts.size()) p.tags.add(texts.get(j) + "级" + texts.get(j + 2));
                    j += 3;
                }
                break;
            }
        }
        if (p.name.isEmpty() || p.rating == null) return null;
        return p;
    }

    private Profile readProfile(long timeoutMs) {
        long start = System.currentTimeMillis();
        long end = start + timeoutMs;
        Profile best = null;
        while (System.currentTimeMillis() < end) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null) {
                List<String> texts = new ArrayList<>();
                collectTexts(root, texts);
                Profile p = parseProfile(texts);
                if (p != null) {
                    best = p;
                    // 主页是分块渲染的：等 完美战力 / 火力 / 标签 都出现后再返回，避免只读到上半屏
                    boolean core = p.score != null && p.fire != null && p.we != null && p.adr != null && p.hs != null && p.winRate != null;
                    boolean tagsReady = !p.tags.isEmpty() || System.currentTimeMillis() - start > 1800;
                    if (core && tagsReady) return p;
                }
            }
            sleep(150);
        }
        return best;
    }

    private void applyProfile(Collected c, Profile p) {
        c.profileOk = true;
        if (p.score != null) c.score = p.score;
        c.seasonRating = p.rating;
        c.pWe = p.we;
        c.hs = p.hs;
        c.winRate = p.winRate;
        c.adr = p.adr;
        c.matches = p.matches;
        c.fire = p.fire;
        c.tags = p.tags;
    }

    /* ------------------------------------------------------------ 组装 roster（与 ELO LAB 约定一致） */
    private static void putDouble(JSONObject o, String key, Double v) throws Exception {
        if (v != null) o.put(key, v.doubleValue());
    }

    private static JSONObject blankPlayer() throws Exception {
        JSONObject o = new JSONObject();
        o.put("name", "");
        o.put("rating", 1.0);
        o.put("extra", JSONObject.NULL);
        return o;
    }

    private JSONObject buildRoster(List<Collected> targets) throws Exception {
        JSONArray us = new JSONArray();
        JSONArray them = new JSONArray();
        for (Collected c : targets) {
            JSONObject o = new JSONObject();
            o.put("name", c.name == null ? "" : c.name);
            if (c.score != null) o.put("elo", c.score.doubleValue());
            if (c.arenaRating != null) o.put("rating", c.arenaRating.doubleValue());
            if (c.adr != null) o.put("adr", c.adr.doubleValue());
            if (c.kills != null) o.put("kills", c.kills.intValue());
            if (c.deaths != null) o.put("deaths", c.deaths.intValue());
            if (c.profileOk) {
                JSONObject ex = new JSONObject();
                putDouble(ex, "we", c.pWe);
                putDouble(ex, "hs", c.hs);
                putDouble(ex, "winRate", c.winRate);
                putDouble(ex, "seasonRating", c.seasonRating);
                putDouble(ex, "matches", c.matches);
                putDouble(ex, "fire", c.fire);
                ex.put("tags", new JSONArray(c.tags));
                putDouble(ex, "arenaWe", c.arenaWe);
                ex.put("wld", c.wld == null ? "" : c.wld);
                ex.put("kda", c.kda == null ? "" : c.kda);
                o.put("extra", ex);
            } else {
                o.put("extra", JSONObject.NULL);
            }
            if (c.side.equals("us")) us.put(o);
            else them.put(o);
        }
        while (us.length() < 5) us.put(blankPlayer());
        while (them.length() < 5) them.put(blankPlayer());
        JSONObject roster = new JSONObject();
        roster.put("us", us);
        roster.put("them", them);
        return roster;
    }
}
