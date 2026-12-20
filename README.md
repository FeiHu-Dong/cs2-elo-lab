# ELO LAB · CS2 完美平台赛前预测与复盘工具

面向 **完美世界竞技平台（PWA）CS2 天梯** 的个人向赛前预测 / 复盘工具集合：纯前端零依赖的 PC 网页版、不依赖电脑的 Android 独立 App，以及可选的 PC 端 ADB 采集脚本。

> 非官方工具，与完美世界竞技平台无关联。只读取页面上公开展示的数据，不接入游戏客户端、不读取游戏内存、不调用未公开接口，也不提供任何影响对局公平性的功能。

---

## 一、仓库结构

| 目录 | 内容 |
| --- | --- |
| [`cs2-elo-lab/`](cs2-elo-lab/) | PC 网页版 ELO LAB：单局分析 / 全局分析 / 实时胜率 / 数据管理，以及独立的**赛前预测单页** `pre.html`（纯 HTML + JS，无构建、无依赖） |
| [`pwa-live-assist/`](pwa-live-assist/) | **Android 独立 App「ELO LAB 助手」**：内嵌赛前预测页，用无障碍服务在观将台自动点开 10 名选手主页并读取赛季数据，全程不依赖电脑 |
| [`pwa-live-collector/`](pwa-live-collector/) | PC 端 ADB 自动采集脚本（`collect.py`）与本地服务（`server.py`），作为手机 App 的备用方案 |

---

## 二、手机 App（推荐）

**安装包：** [`pwa-live-assist/ELO-LAB-Assist-v1.0.0-debug.apk`](pwa-live-assist/ELO-LAB-Assist-v1.0.0-debug.apk)（约 82 KB）
也可在 Releases 页面下载：GitHub / Gitee（见文末）。

- 包名 `com.elolab.assist`，最低 Android 8.0（API 26），targetSdk 33
- 只需要「无障碍服务」权限：不联网、不读存储、不需要悬浮窗权限、不需要 root
- 当前为 debug 签名构建，可直接侧载安装

### 使用步骤

1. 安装 APK，打开 App，按提示开启无障碍服务（设置 → 更多设置 → 无障碍 → 已下载的应用 → ELO LAB 自动采集）。
2. 点「去观将台采集」，切到 **完美世界电竞 → 完美平台 → 观将台 → 队员对比**（5 行 × 2 名选手）。
3. 点屏幕底部居中的悬浮球「开始采集」，等待约 20–30 秒：App 会自动逐个点开 10 名选手的昵称 → 个人主页 → 读取赛季数据 → 返回。
4. 采集完成后自动跳到 **赛前预测** 页：显示双方平均战力、团队综合评分、胜/平/负概率（含 12:12 判平）、最可能比分、8 项数据对比、10 名选手卡片和分析结论。

App 只有一个主界面「赛前预测」，右上角「设置」打开底部面板：

- 7 项指标权重（战力、赛季 Rating、WE、ADR、火力、爆头率、赛季胜率），合计恒为 100%
- 预设：默认均衡 / 重战绩 / 重火力 / 重段位
- 队伍综合指数中「全队平均」占比（50%–100%，默认 65%，其余为队内前二）
- 指数差灵敏度 `scale`（4–20，默认 9）
- 低场次收缩 `K`（0–40，默认 0 关闭；开启后场次少的选手向 50 中性收缩）
- 显示各指标子分、恢复默认、清空名单

更详细的说明见 [`pwa-live-assist/README.md`](pwa-live-assist/README.md)。

---

## 三、赛前模型（基于 10 名选手赛季总数据）

**口径：** 只使用个人主页「完美平台」页签的赛季总数据。观将台每行的 K/D/A、胜负平、Rating Pro、WE 是**本局实时数据**，只用于定位选手与点击昵称，绝不进入赛前模型（避免数据泄漏）。

1. **单人综合评分 `ovr`（0–100，50 ≈ 平均）**：7 项赛季数据换算为子分（截断到 5–95）后按权重归一化加权；缺项自动把权重按比例分给其余项。
2. **队伍综合指数** = `0.65 × 全队平均 ovr + 0.35 × 队内前二平均`。
3. **指数差** `d = 我方 − 对方` → `logit = clamp(d / 9, −1.3, 1.3)` → 预期得分 `ES = sigmoid(logit)`。
4. 按 **12:12 判平** 规则反解每回合胜率，再用动态规划得到胜 / 平 / 负概率、最可能比分与预计总回合（均势时约 41.9% 胜 / 16.1% 平 / 41.9% 负）。

默认权重与子分公式：

| 指标 | 子分公式 | 默认权重 |
| --- | --- | --- |
| 完美战力 | `50 + (战力 − 2000) / 4` | 26% |
| 赛季 Rating | `50 + (Rating − 1.08) × 100` | 23% |
| WE | `50 + (WE − 9.2) × 30` | 14% |
| ADR | `50 + (ADR − 78) × 1.2` | 14% |
| 火力 | `50 + (火力 − 62) × 0.9` | 10% |
| 爆头率 | `50 + (爆头率 − 48) × 1.0` | 6% |
| 赛季胜率 | `50 + (胜率 − 56) × 1.0` | 7% |

> 权重、基准值与刻度是经验先验，尚未用真实赛果做统计校准；单局随机性很强，结果仅供个人赛前参考。

---

## 四、PC 网页版 ELO LAB

打开 [`cs2-elo-lab/index.html`](cs2-elo-lab/index.html) 即可使用（Chrome / Edge，无需服务器）：

- **单局分析**：综合胜率、胜/平/负概率、Shapley 贡献、阵容雷达、经济对比、ELO 结算复盘
- **全局分析**：ELO 走势、K 值 / 表现修正回归拟合、匹配质量、下一局蒙特卡洛预测
- **实时胜率**：赛中按双方 5 人数据与经济/回合/势头更新胜率
- **数据管理**：本地 `localStorage` 存储，支持新增 / 导入 CSV / 导入 JSON / 导出备份
- **赛前预测单页**：[`cs2-elo-lab/pre.html`](cs2-elo-lab/pre.html)，与 App 内页面一致，支持 `#roster=<base64url>` 导入采集名单

---

## 五、PC 端 ADB 采集（可选）

[`pwa-live-collector/`](pwa-live-collector/) 提供与手机 App 相同思路的电脑端脚本：手机通过 USB 连接并停留在观将台「队员对比」页，运行 `start_collect.bat` 或 `python collect.py`，脚本自动采集 10 人并打开 ELO LAB。详见该目录 README。

---

## 六、重新构建 Android App

环境：JDK 17、Android SDK（platforms;android-34、build-tools;34.0.0）、Gradle 8.7、AGP 8.5.2。工程无第三方依赖（纯 Android Framework：WebView + AccessibilityService）。

```bash
cd pwa-live-assist
gradle assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

App 内网页资源位于 `pwa-live-assist/app/src/main/assets/www/`，修改 `cs2-elo-lab/` 下的 `pre.html`、`engine.js`、`pre.js`、`pre.css`、`style.css` 后需同步到该目录再打包。

---

## 七、链接

- GitHub：<https://github.com/FeiHu-Dong/cs2-elo-lab>
- Gitee：<https://gitee.com/feihu-dong/cs2-elo-lab>

## 免责声明

本项目为个人学习与复盘用途，与完美世界竞技平台官方无关。所有预测结果基于公开页面数据的统计近似，不构成任何胜负保证。
