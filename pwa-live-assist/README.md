# ELO LAB 助手 · 手机独立 App（Android · 赛前预测单页）

不用电脑、不用 root。**只有一个界面：赛前预测**（不做实时预测）。  
打开观将台 → 点底部悬浮球「开始采集」→ App 自动逐个点开 10 名选手的个人主页读取数据 → 自动跳到赛前预测页，把 10 名选手的数据放在一起，按各选手总数据预测本局走向。

- 安装包：`pwa-live-assist/ELO-LAB-Assist-v1.0.0-debug.apk`（约 100 KB）
- 包名：`com.elolab.assist`；最低 Android 8.0（API 26）
- 测试设备：Redmi Note 12T Pro（Android 13，1080×2460）
- 权限：只需要「无障碍服务」。不联网、不读存储、不需要悬浮窗权限、不需要 root。
- 本次已通过 ADB 安装到手机并开启无障碍服务，可以直接测试。

---

## 一、怎么用

1. 打开 App（首次是空状态，可点「查看示例数据」先看效果）。
2. 点右上角或空状态里的 **「去观将台采集」**，切到 **完美世界电竞 → 完美平台 → 观将台 → 队员对比**（5 行 × 2 名选手的页面），保持亮屏。
3. 屏幕**底部居中**出现悬浮球 **「开始采集」**（可拖动；位置不遮挡任何昵称点击点）。
4. 点悬浮球：变成「采集中 1/10 … 10/10」，自动逐个点开选手**昵称**（整行/头像只会展开地图数据，昵称才进个人主页）→ 读取个人主页 → 返回 → 下一位。
5. 采集完成后自动打开 App 的 **赛前预测** 页，10 名选手全部填入并给出预测；采集期间不要操作手机。首次加载约 1–2 秒空白属正常。

实测（真机观将台）：三轮完整采集均 **10/10 名选手读到个人主页**，用时约 **20–30 秒**。

---

## 二、赛前预测页有什么

只有一个页面，从上到下：

1. **预测卡**
   - 我方 / 对方 **平均战力**、**团队综合评分**（如 61.4 : 59.5）
   - 环形仪表：**赛前胜率** + 胜 / 平 / 负三档概率（含 12:12 判平）
   - **最可能胜局**（如 13 : 11，8.4%）、**平局概率**、**预计总回合**
   - 一句话结论（判定 + 优势项 + 风险项 + 最可能比分）
2. **团队数据对比**（8 项，双向条形 + 差值）：综合评分、平均战力、赛季 Rating、WE、ADR、爆头率、赛季胜率、火力。
3. **我方选手 / 对方选手**（各 5 张卡，按综合评分从高到低）
   - 综合评分（0–100）、队内最高/最低标记、位置标签（A级狙击 等）
   - 8 项数据：战力、赛季 Rating、WE、ADR、爆头率、赛季胜率、火力、赛季场次
4. **分析结论**（6 条）：团队综合、数据面占优/劣势、双方核心、短板对比、样本与口径、模型预测。

没有实时比分/经济/势头输入，也没有其他分页。

### 设置界面

右上角「设置」打开底部面板（同一页内弹出，不新增页面），修改后立即重算并保存到 `localStorage`（键 `elolab:pre:settings`）：

- **指标权重**（7 项滑块，合计始终 100%）：战力、赛季 Rating、WE、ADR、火力、爆头率、赛季胜率。拖动某一项时其余权重按比例自动调整；预设：默认均衡 / 重战绩 / 重火力 / 重段位。
- **队伍综合指数**：全队平均占比 50%–100%（默认 65%），其余为队内前二占比。
- **指数差灵敏度**：`logit = 指数差 ÷ 该值`，范围 4–16（默认 9）；越小，同样分差给出的胜率变化越大。
- **低场次收缩**：K = 0–40（默认 0 关闭）。开启后，赛季场次少的选手综合评分向 50 中性收缩：`置信度 = 场次 ÷ (场次 + K)`；建议 15–25。
- **在选手卡片显示各指标子分**：开关，默认关；打开后每名选手卡底部显示 7 项子分（0–100）。
- **恢复默认设置**：恢复上面的默认参数（不影响已保存名单）。
- **清空已保存名单**：删除本机保存的最近一次采集名单，回到空状态。
- 页面底部「当前模型参数」一行会随设置实时更新，方便确认当前用的是哪套权重。

---

## 三、预测模型（基于 10 名选手总数据）

### 1. 单人综合评分（0–100，50 ≈ 平均）

**只使用个人主页的赛季总数据。** 观将台每行的 K/D/A、胜负平、Rating Pro、WE 是**本局实时数据**，不参与赛前预测（只用来定位选手、点昵称进个人主页）。

先把各项赛季数据换算成 0–100 的子分（超出范围会截断到 5–95）：

| 指标 | 来源 | 子分公式 | 权重 |
| --- | --- | --- | --- |
| 战力 | 个人主页「完美战力」 | `50 + (战力 − 2000) / 4` | 26% |
| 赛季 Rating | 个人主页 Rating Pro | `50 + (Rating − 1.08) × 100` | 23% |
| WE | 个人主页 WE | `50 + (WE − 9.2) × 30` | 14% |
| ADR | 个人主页 ADR | `50 + (ADR − 78) × 1.2` | 14% |
| 火力 | 个人主页 火力 | `50 + (火力 − 62) × 0.9` | 10% |
| 爆头率 | 个人主页 爆头率 | `50 + (爆头率 − 48) × 1.0` | 6% |
| 赛季胜率 | 个人主页 胜率 | `50 + (胜率 − 56) × 1.0` | 7% |

- 综合评分 = 可用指标按权重归一化加权平均；缺哪项就自动把权重按比例分给其余项。
- 没读到个人主页的选手按 50 中性处理，并在卡片上提示；赛季场次也会展示，用于判断样本可靠性。
- 以上权重是默认值，可在「设置」里调整（合计自动保持 100%）；开启「低场次收缩」后，综合评分会按 `场次 ÷ (场次 + K)` 向 50 收缩。

### 2. 队伍综合指数与胜负

- 队伍综合指数 = `0.65 × 全队平均综合评分 + 0.35 × 队内前二平均`（体现核心/大腿效应；未采集的选手按 50 中性处理）。
- 双方指数差 `d = 我方 − 对方` → `logit = clamp(d / 9, −1.3, 1.3)` → 预期得分 `ES = sigmoid(logit)`。
- 由 ES 按 **12:12 判平** 规则换算成 胜 / 平 / 负 概率（均势 ES=50% 时胜率约 41.9%、平 16.1%，所以胜率不是 50%）。
- 用对应的每回合胜率做动态规划，得到最可能比分与**预计总回合**；最可能胜局取胜局中概率最高的比分。

> 实测样例（2026-12-20 14:11 采集，仅用个人主页赛季数据）：我方 2049 vs 2098 平均战力，综合 60.6 vs 60.2 → 胜 43.0% / 平 16.1% / 负 40.9%，最可能胜局 13:11，预计 21.8 回合，判定「势均力敌」。  
> 该样例中我方 ADR/火力/赛季 Rating 占优，对方平均战力/爆头率更高——双方基本五五开。  
> 修正记录：早期版本误把观将台本局实时数据当成"近期状态"计入（8%+6%），会把赛中已发生的信息泄漏进"赛前预测"，现已完全剔除。

### 3. 局限

- 只看赛前可得的个人主页赛季总数据，不含本局实时比分/经济/手感，也不含观将台本局实时数据。
- 权重与刻度是经验先验，不是官方公式；样本（赛季场次）很少的选手波动更大，单局随机性很强。
- 只用于个人赛前参考，不构成任何结果保证。

---

## 四、采集字段与映射

| 来源 | 字段 | 用途 |
| --- | --- | --- |
| 观将台 | 昵称、K/D/A、胜负平、Rating Pro、WE | **仅用于定位 5 行选手、点击昵称进入个人主页**；这些是本局实时数据，不参与赛前预测 |
| 个人主页 | 完美战力、赛季 Rating Pro、WE、爆头率、胜率、ADR、赛季场次、火力、位置标签 | 赛前预测的全部输入 |

- 采集完成后的名单保存在 WebView `localStorage`（键 `elolab:pre:roster`），下次打开 App 直接显示上次预测；也可在空状态点「查看示例数据」。
- App 内 `files/roster-last.json` 保存最近一次名单；ELO LAB 网页版的「导入采集 JSON」仍可手动导入。

---

## 五、实现细节

- **`LiveAssistService`（AccessibilityService）**
  - 完美世界电竞（`com.pwrd.steam.esports`）在前台时，用 `TYPE_ACCESSIBILITY_OVERLAY` 显示底部居中悬浮球；切回本 App 或其他应用时隐藏。
  - 观将台：遍历无障碍节点，找 `text` 含「胜负平」与「Rating Pro」的 Button，正则解析 5 行 × 2 人及 `bounds`。
  - 点击昵称：`dispatchGesture` 点击 `左：left + 0.21×行宽`、`右：right − 0.16×行宽`、`y：top + 0.107×行宽`。
  - 个人主页：读取 `PersonalDataCenterActivity` 文本，解析昵称、完美战力、赛季 Rating、WE、爆头率、胜率、ADR、赛季场次、火力、标签；**主页是分块渲染的**，会等 战力/火力/WE/ADR/爆头率/胜率/标签 都出现后再返回（最多等 3 秒），避免只读到上半屏。
  - 10 人完成后组装 `{us:[...], them:[...]}`，Base64URL 编码经 Intent 传给 `MainActivity`。
- **`MainActivity`**：WebView 加载 `file:///android_asset/www/pre.html?t=...#roster=<hash>`；`pre.js` 解析 hash 并渲染；`Android.openArena()` JS 桥接用于「去观将台采集」按钮（Manifest 已声明 `<queries><package android:name="com.pwrd.steam.esports" /></queries>`，适配 Android 11+ 包可见性）。
- **页面文件**：`assets/www/pre.html` + `assets/pre.js` + `assets/pre.css` + `assets/style.css` + `assets/engine.js`（其中 `engine.js` 新增 `playerOverall / teamPreAggregate / preMatchAnalysis`）。

---

## 六、开启步骤（重装 / 被关闭后）

### 手机上手动开启

1. 安装 APK（允许安装未知来源应用）。
2. 打开「ELO LAB 助手」，按提示去开启无障碍；或：**设置 → 更多设置 → 无障碍 → 已下载的应用 → ELO LAB 自动采集 → 开启**。
3. 小米/红米建议把省电策略设为「无限制」、允许自启动，避免无障碍服务被回收。
4. 若开关灰色（受限设置）：应用信息右上角「允许受限设置」，或用下面 ADB 方式。

### ADB 一键

```bash
adb install -r ELO-LAB-Assist-v1.0.0-debug.apk
adb shell settings put secure enabled_accessibility_services com.elolab.assist/com.elolab.assist.LiveAssistService
adb shell settings put secure accessibility_enabled 1
adb shell cmd deviceidle whitelist +com.elolab.assist
adb shell dumpsys accessibility | grep -E "Bound services|Enabled services" | grep -i elolab
```

---

## 七、重新打包

```bat
set JAVA_HOME=C:\Program Files\Java\jdk-17.0.1
set ANDROID_HOME=C:\android-sdk
cd C:\elolab-build\project
C:\gradle-8.7\bin\gradle.bat assembleDebug --no-daemon
```

- 工程：`pwa-live-assist/`（纯 Java，无第三方依赖；AGP 8.5.2 / compileSdk 34 / minSdk 26 / targetSdk 33）。
- 若修改了 `cs2-elo-lab/pre.html` 或 `assets/{engine.js,style.css,pre.js,pre.css}`，需要把它们复制到 `pwa-live-assist/app/src/main/assets/www/` 再打包。
- 本机工具链：SDK `C:\android-sdk`、Gradle `C:\gradle-8.7`、Gradle 缓存 `C:\Users\Administrator\.gradle`；不再打包时可删除。

```text
pwa-live-assist/
├─ ELO-LAB-Assist-v1.0.0-debug.apk
├─ settings.gradle / build.gradle / gradle.properties
├─ app/
│  ├─ build.gradle
│  └─ src/main/
│     ├─ AndroidManifest.xml
│     ├─ java/com/elolab/assist/MainActivity.java
│     ├─ java/com/elolab/assist/LiveAssistService.java
│     ├─ res/xml/accessibility_service_config.xml, res/values/strings.xml, res/drawable/ic_launcher.xml
│     └─ assets/www/{pre.html, assets/{style.css,pre.css,engine.js,pre.js}}
└─ README.md
```

---

## 八、常见问题

- **悬浮球不出现**：确认无障碍服务已开启/绑定（设置或 `dumpsys accessibility`），省电策略设为无限制；切到观将台后重新触发一次窗口切换。
- **点悬浮球提示「没有识别到观将台…」**：当前不在观将台「队员对比」标签（可能停留在阵营对比/击杀点位，或不在 PWA 内）。
- **个别选手显示 `--` 或未读主页**：会保留观将台数据继续采集并提示；重新点一次悬浮球采集即可。个人主页字段读取已等待分块渲染齐全。
- **采集完成后先灰一下**：WebView 正在加载本地页面，1–2 秒后正常显示。
- **PWA 改版**：观将台文本格式/主页字段/布局变化时，调整 `LiveAssistService` 的 `ROW_PATTERN`、`tapName` 比例（`0.21 / 0.16 / 0.107`）或 `parseProfile`。
- **合规**：仅读取观将台与个人主页公开展示的数据，仅点击当前对局 10 名选手的昵称与返回键；不修改游戏、不读取游戏内存、不联网上传。请遵守平台用户协议，不要高频或批量刷取。
