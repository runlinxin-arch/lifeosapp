# LifeOS 迭代计划 M6 — 健身与饮食模块（PRD 副本）

> **唯一真源**：本文档。`个人训练助手` 仓库里同名文件只是指向这里的指针（2026-12-02 起），不要在两处分别维护。
>
> **本文档性质**：`PRD.md` 的**派生副本**，不是 PRD 替代品。PRD 正文保持不动；本文只覆盖 M6 这一轮迭代的范围、口径与验收，并在末尾列出必须回写 PRD 的条目。
>
> **源文档**：`PRD.md`（master，最后更新 2026-11-13），尤其 §4.5 健身、§4.6 饮食、§5 模块关系、§6 数据持久化、§7 非目标、§8.7 生活模块验收。
>
> **代码基线**：`LATEST_VERSION = 9`（`src/main/db/index.ts`），本轮新增 **v10**；migration v1–v9 已发布，**一行都不许改**。
>
> **状态**：C1–C4 已落地并通过 A1–A8 验收（2026-12-02）。§12 的 Q1/Q2/D3 已定为「按建议采纳」；Q4/Q5/Q6 按建议实现。

---

## 0. 一句话说明这轮在改什么

M4 的健身/饮食是**记录本**：计划是七格自由文本，打卡是动作清单，摄入只报合计，没有目标、没有约束、没有周期。

M6 把它改成**状态机**：每天有类型的（全场/下肢/技术/上肢/轻松跑/赛前唤醒/休息），类型派生出膝负荷与热量目标，负荷在滚动 48 小时窗口里受 130% 配额约束，连续两周的表现信号会触发熔断。

**验收的最终判据不是"多了几个字段"，而是：违规排法会被界面挡住，不是靠人记住。**

---

## 1. 目标与非目标

### 1.1 目标

| # | 目标 | 可验证形式 |
|---|---|---|
| G1 | 计划从自由文本升级为「日类型」，类型唯一决定膝负荷配额与热量档位 | `planForDate` 返回类型而非字符串；两个派生表在 `shared/` 里是纯函数 |
| G2 | 膝负荷配额在滚动 48h 窗口内校验，破线即提示 | 排「周五技术 + 周六全场」时 PlanEditor 标红并给出唯一允许的降级 |
| G3 | 每日四数（热量/蛋白/脂肪/碳水）按类型给出，蛋白与脂肪有下限 | NutritionPanel 显示「已摄入 / 目标」与达标标记 |
| G4 | 9 周周期 + 检查点，缺口只由规则改 | `fitness_cycles` 表 + 检查点记录；今日面板上的目标值只读 |
| G5 | 熔断可判：弹跳、掉速、深蹲/硬拉 5%、膝信号有字段 | `circuitBreaker()` 输入真实记录，输出命中项与是否触发 |
| G6 | 数据不足时显示样本数，不显示假均值 | `rollingMean` 返回 `{ mean, samples }`，`samples` 不足时 `mean = null` |

### 1.2 非目标（本轮明确不做）

- 不联网、不调用任何模型、不做图片识别（延续 PRD §7）。
- 不做推送/早报/周报投递——那是外部助手的事，本仓库只暴露数据与判断。
- 不做多用户、不做云端同步、不做手机端。
- 不新增侧栏模块：全部改动落在既有「健身」「饮食」两页内，避免 `ModuleKey` / `TaskSource` / 模块色 / 今日卡片全套跟随。

---

## 2. 与现行 PRD 的偏差（必须回写）

| # | PRD 条目 | 原文口径 | M6 新口径 | 回写动作 |
|---|---|---|---|---|
| D1 | §4.5 健身 | 计划 / 打卡 / 身体数据 / 统计 | 增加「日类型与负荷配额」「周期与检查点」「腰围·弹跳·膝信号」 | 改 §4.5 增三节 |
| D2 | §4.6 饮食 | 三餐打卡、营养追踪、饮食计划 | 增加「按日类型的目标对照」 | 改 §4.6 |
| D3 | §7 非目标（`PRD.md:219`） | **「饮食目标」列为非目标** | 撤销该条；改为「不做食物库、不做饮水记录」 | 删一条、留两条 |
| D4 | §8.7 验收 | 健身/饮食四条 | 追加 M6 六条（见 §10） | 增补 |
| D5 | `NutritionPanel.tsx:8` | 注释「纯数值展示（PRD L109；不做目标值与进度条）」 | 目标对照是本轮核心 | 改实现时同步改注释；顺带修正行号——对应 PRD 实为 `PRD.md:108` |
| D6 | §6 数据持久化 | 「SQLite（better-sqlite3，WAL 模式）」 | 实现早已是 `node:sqlite` | 顺手改文档，消除已知漂移 |

**D3 是产品决策，不是技术决策。** 写代码前先在 PRD 里把它废掉，否则验收时文档自相矛盾。

---

## 3. 概念模型

### 3.1 日类型（唯一真源）

| type | 中文 | 膝负荷 | 热量档位 |
|---|---|---|---|
| `full_court` | 全场 | 100% | 2750 |
| `lower_strength` | 下肢力量 | 60% | 2750 |
| `tech` | 技术训练 | 50% | 2400 |
| `upper` | 上肢力量 | 30% | 2400 |
| `easy_run` | 轻松跑 | 30% | 2280 |
| `pregame` | 赛前唤醒 | 30% | 2500 |
| `rest` | 休息 | 0% | 2280 |

**负荷由类型派生，不允许手填百分比。** 手填字段第二天就会被填成 20%。同理，热量档位不在界面上可编辑，只能改周期参数。

### 3.2 未记录语义（本轮最容易做错的一条）

- `workout_logs.day_type IS NULL` **不等于休息**，等于 `unknown`。
- 膝负荷窗口里出现 `unknown` → 判定为 `unknown`，**不当作 0%** 通过校验。
- 界面必须把 `unknown` 显示成黄色「未记录」，而不是灰掉当作没练。

漏记一天就让规则自我通过，是这类系统最常见的失效模式；宁可天天看到黄标。

### 3.3 计划与实际分离

- `workout_plans.day_types`：打算练什么。
- `workout_logs.day_type`：实际练了什么。
- 规则引擎**只吃实际**；没实际且有计划 → 用计划兜底并在结果里标 `assumed: true`。

---

## 4. 数据模型 v10

> 全部走既有的局部 helper `addColumnIfMissing()`（`src/main/db/index.ts:15`，该文件内部使用，未导出），新表用 `CREATE TABLE IF NOT EXISTS`，整个迁移在 `runMigrations` 的单事务里。

```sql
-- 计划：星期 → 日类型。键沿用 ISO 数字 "1"–"7"（与 schedule 同口径）
ALTER TABLE workout_plans ADD COLUMN day_types TEXT NOT NULL DEFAULT '{}';

-- 打卡：实际日类型（NULL = 未记录）；掉速等表现位
ALTER TABLE workout_logs ADD COLUMN day_type TEXT;
ALTER TABLE workout_logs ADD COLUMN flags    TEXT NOT NULL DEFAULT '[]';

-- 身体数据：补三个可测字段
ALTER TABLE body_metrics ADD COLUMN waist_cm    REAL;
ALTER TABLE body_metrics ADD COLUMN jump_cm     REAL;
ALTER TABLE body_metrics ADD COLUMN knee_signal TEXT;

-- 周期
CREATE TABLE IF NOT EXISTS fitness_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_weight REAL,
  goal_body_fat REAL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','done')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 检查点：周次 + 项目 唯一
CREATE TABLE IF NOT EXISTS fitness_cycle_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id INTEGER NOT NULL REFERENCES fitness_cycles(id) ON DELETE CASCADE,
  week_no INTEGER NOT NULL CHECK (week_no >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('waist','weight','jump','squat','body_fat','note')),
  value REAL,
  note TEXT,
  checked_at TEXT,
  UNIQUE(cycle_id, week_no, kind)
);
CREATE INDEX IF NOT EXISTS idx_cycle_checks ON fitness_cycle_checks(cycle_id, week_no);
```

**兼容策略**：`day_types` 默认 `'{}'`，老库升级后所有天都是「未标注」。PlanEditor 必须显示这个状态并提供一键补标，**不许猜**（把 `"胸"` 猜成 `upper` 是错的，胸不在本模型的语义里）。

---

## 5. 规则规格（`src/shared/cycleRules.ts`）

全部纯函数，无 IO，无 `Date.now()`（日期一律由参数传入）——与 `fitnessStats.ts` / `dietStats.ts` 同风格，便于测试。

```ts
export type DayType = 'full_court' | 'lower_strength' | 'tech' | 'upper' | 'easy_run' | 'pregame' | 'rest'
export type KneeSignal = 'none' | 'mild' | 'sharp'

export interface LoadWindow {
  from: string; to: string
  total: number            // 已知日的负荷和
  unknownDays: number      // 窗口内 unknown 天数
  verdict: 'ok' | 'over' | 'unknown'
}

/** 滚动 48h 配额：入参须含 3 个连续自然日（T-1、T、T+1 由调用方决定），任意相邻两日为一窗口 */
export function kneeLoad48h(days: { date: string; type: DayType | null }[]): LoadWindow[]

export interface Target { kcal: number; protein: number; fat: number; carbs: number }
export function calorieTarget(t: DayType): Target

export function weeklyDeficit(types: DayType[]): { kcal: number; kgPerWeek: number; avgIntake: number }
export function rollingMean(rows: { date: string; weight: number }[], end: string, days: number): { mean: number | null; samples: number }
export function circuitBreaker(...): { hit: number; triggered: boolean; reasons: string[] }
```

### 5.1 热量档位表（自洽，逐档验算）

蛋白 130 g（520 kcal）、脂肪 52 g（468 kcal）为每日下限，固定不变；碳水为余量。

| 类型 | kcal | 蛋白 | 脂肪 | 碳水 | 验算 | 缺口 |
|---|---|---|---|---|---|---|
| 全场 / 下肢 | 2750 | 130 | 52 | 440 | 520+468+1760 = 2748 | 0 |
| 赛前唤醒 | 2500 | 130 | 52 | 378 | 520+468+1512 = 2500 | 250 |
| 技术 / 上肢 | 2400 | 130 | 52 | 353 | 520+468+1412 = 2400 | 350 |
| 轻松跑 / 休息 | 2280 | 130 | 52 | 323 | 520+468+1292 = 2280 | 470 |

**默认周模板实算**（一 upper / 二 tech / 三 lower / 四 run / 五 pregame / 六 full / 日 rest）：

```
缺口 = 350 + 350 + 0 + 470 + 250 + 0 + 470 = 1890 kcal/周
摄入 = 19250 − 1890 = 17360 → 日均 2480
速率 = 1890 / 7700 = 0.245 kg/周   ✅ 落在 0.22–0.25 目标带内
```

（旧文档写的「周缺口 1600–1700、日均 2500」算错了约 300 kcal；本表是修正值，并由测试钉住：`weeklyDeficit(默认模板)` 必须落在 1750–1950。）

### 5.2 膝负荷模板校验

```
(一,二) 30+50  =  80
(二,三) 50+60  = 110
(三,四) 60+30  =  90
(四,五) 30+30  =  60
(五,六) 30+100 = 130   ← 恰好等于上限，不允许再加任何技术训练
(六,日) 100+0  = 100
```

**这是对旧方案「周五技术 40% + 周六全场 100% = 140%」的修正**：周五降级为赛前唤醒（30%），模板才合规。规则是「≤130%」，130 合法；把周五再升成技术训练（50%）立刻破线，PlanEditor 必须在这个位置拦住。

### 5.3 边界约定

| 场景 | 行为 |
|---|---|
| 窗口内有 `unknown` | `verdict = 'unknown'`，不报 over，也不报 ok |
| 窗口合计正好 130 | `ok`（规则是 ≤） |
| `rollingMean` 样本 < 3 | `mean = null`，界面显示「数据 n/7 天」 |
| 周期无 `fitness_cycles` 记录 | 界面提示新建周期，目标区置灰，不套默认值 |
| 熔断命中 | 只输出结论与建议档位，**不自动改** `fitness_cycles`；改档位必须是一次显式操作并留 `fitness_cycle_checks` 记录 |

最后一条是「缺口只由规则改，不由情绪改」的落地形式：程序可以判断，但不能替人改。

---

## 6. 接口与状态

| 层 | 文件 | 新增 |
|---|---|---|
| db | `src/main/db/fitness.ts` | `getDayTypes` / `setDayTypes`（并入现有 plan 读写）、`upsertMetric` 扩展三字段 |
| db | `src/main/db/cycle.ts`（新） | `listCycles` `createCycle` `updateCycle` `activeCycle` `listChecks` `upsertCheck` |
| ipc | `src/main/ipc.ts` | `cycle:*` 六条；`fitness:plan:update` 载荷加 `dayTypes` |
| preload | `src/preload/index.ts` | 对应 `window.api.cycle.*` |
| store | `src/renderer/src/stores/cycleStore.ts`（新） | `cycles` `activeId` `checks` `load` `create` `saveCheck` |
| store | `fitnessStore.ts` | `plan.dayTypes` 纳入现有 `updatePlan` 补丁类型 |

IPC 一律走主进程，渲染进程不碰 `node:sqlite`（PRD §6 已有硬约束，本轮不破例）。

---

## 7. UI 改动（逐文件）

| 文件 | 改动 |
|---|---|
| `plan/PlanEditor.tsx` | 七格从单个文本框改成「类型下拉 + 内容文本框」；类型为空的格子显示「未标注」黄标；同格下方按当前窗口实时显示 48h 合计与 `over` 红标 |
| `fitness/FitnessPage.tsx` | 顶部加周期条：`第 N/9 周 · 检查点倒计时 · 本周缺口 1890 kcal`；无周期时给「新建周期」入口 |
| `fitness/TodayWorkout.tsx` | `startEdit` 从 `planForDate` 预填今日动作（现在是从 `[]` 开始，计划只是徽标）；打卡时写入 `day_type` 与 `flags`（「后半程掉速」勾选） |
| `fitness/BodyTrend.tsx` | 曲线可切换 体重 / 腰围 / 弹跳；显示「周均重（n/7 采样）」而非裸点 |
| `fitness/WeeklyStats.tsx` | 加三项：完成率（打卡天数/计划天数）、蛋白达标天数、周均重采样数 |
| `diet/NutritionPanel.tsx` | 加「已摄入 / 目标」与差值；蛋白不足与脂肪低于 52 g 各给一条提示；目标区只读并注明来源「由今日类型决定」 |
| `diet/DietPage.tsx` | 顶部显示今日类型；类型未标注时提示「先标注今天练什么」 |
| `today/TodayPage.tsx` | 训练卡片受 `day_type` 驱动（PRD §5 第 3 条本来就写了，M5 未落地），本轮随 C3 落地 |

样式沿用既有 token（`--card` / `--border` / `--accent`），健身色 `#e74c3c`、饮食色 `#f39c12` 不变。不新增页面、不新增侧栏项。

---

## 8. 测试计划

基线：仓库当前 **47 个测试文件**（M4-1 计划里写的「32 文件 / 528 用例」已过时）。**C1 之前先跑一次 `npm test` 记录真实用例数与耗时**，之后所有对比都用这个新数，不要沿用旧数。

| 文件 | 类型 | 关键断言 |
|---|---|---|
| `tests/migrate.test.ts` | 改 | v9 老库升 v10 后：四张既有表数据不丢、新列默认值正确、`LATEST_VERSION === 10` |
| `tests/cycleRules.test.ts`（新） | 增 | 每档宏量合计误差 ≤ 2 kcal；默认模板周缺口 ∈ [1750,1950]；六组 48h 窗口逐一等于 §5.2；`unknown` 不参与合计；`rollingMean` 样本不足返回 null |
| `tests/fitnessContent.test.ts` | 改 | `day_types` 解析容错：非法值 → `{}`；空串 → `{}`；含未知键 → 丢弃 |
| `tests/fitness.test.ts` | 改 | `day_type` 写入/读取；`flags` 默认 `[]`；`plan_id` 删除后历史保留（既有断言不回退） |
| `tests/dietStats.test.ts` | 改 | 差额计算：`已摄入 − 目标`，目标来自 `calorieTarget(dayType)`，不读 settings |
| `tests/cycle.test.ts`（新） | 增 | 同 `(cycle_id, week_no, kind)` 二次写入是覆盖；删除周期级联删检查点 |
| `scripts/acceptance/m6-1-e2e.mjs`（新） | 增 | 见 §10 |

纪律不变：先写失败测试 → 确认红 → 实现 → `npm test` 全绿 → `npm run typecheck` → commit。

---

## 9. 任务拆分

| 步骤 | 内容 | 估时 | commit 信息 |
|---|---|---|---|
| **C1** | v10 迁移（3 处加列 + 2 张表）+ 共享类型 + migrate 测试 | 0.5 d | `feat(M6): 迁移 v10 日类型/身体字段/周期表（+6 测试）` |
| **C2** | `shared/cycleRules.ts` + 全量测试（含热量表与窗口校验） | 1.25 d | `feat(M6): 规则纯函数——负荷窗口/热量档位/熔断/均重（+约 30 测试）` |
| **C3** | `db/cycle.ts` + IPC + preload + store；PlanEditor 类型下拉与破线红标；TodayWorkout 预填与 day_type 写入 | 1.75 d | `feat(M6): 周期数据层与计划结构化（+约 18 测试）` |
| **C4** | NutritionPanel 目标对照、周期条、BodyTrend 多曲线、WeeklyStats 三项、验收脚本 | 1.5 d | `feat(M6): 目标对照与周期视图 + m6 e2e` |
| | **合计** | **5 d** | |

排期前提：§12 的 Q1（类型枚举是否细分健身房 A/B）与 Q2（称重频率）在 C1 前定。这两项改口径会重做迁移。

---

## 10. 验收标准（可执行）

| # | 场景 | 期望 |
|---|---|---|
| A1 | 老库（v9，含真实打卡与体重）启动 | 数据完整；未标注类型的天显示黄标；不崩溃 |
| A2 | 给周一~周日标注默认模板 | 周期条显示「本周缺口 1890 kcal」；六组 48h 窗口无红标 |
| A3 | 把周五改成技术训练 | PlanEditor 立即标红：`五+六 = 150% > 130%`，并给出唯一降级建议「改回赛前唤醒」 |
| A4 | 某天不打卡 | 该天显示「未记录」；次日 48h 窗口判为 `unknown`，不显示 `ok` |
| A5 | 记录三餐 | NutritionPanel 显示 `已摄入 / 2400`（按当天类型），蛋白不足单独提示 |
| A6 | 只记录 3 天体重 | BodyTrend 显示「周均重（3/7 采样）」，不显示 7 日均值 |
| A7 | 连续两周：弹跳下降 + 全场后半程掉速 | 周期条出现熔断提示「命中 2 项 → 缺口收窄至 150 kcal，周期顺延」，且**不自动改**任何数值 |
| A8 | 重启应用 / 重启电脑 | 周期、检查点、日类型全部保留（PRD §8.1 不变） |

A3 与 A4 是本轮的成败判据：**前者证明规则能拦住人，后者证明系统不自我欺骗。**

---

## 11. 风险与回滚

| 风险 | 影响 | 处置 |
|---|---|---|
| 旧 `schedule` 文本被判成类型 | 规则基于错误输入 | 不猜；一律「未标注」；补标是显式操作 |
| `schedule` 语义改动连带既有测试 | 测试大量返工 | C1 先把 `day_types` 加成**独立列**，`schedule` 语义不动，测试零改动；两列并存是刻意的过渡态 |
| 每日多一步「标注类型」导致弃用 | 数据断流 | 类型随计划自动带出，默认一天只需点一次「按计划」；连续 3 天未标注才提示 |
| 目标值被随手改掉 | 破坏「缺口只由规则改」 | 目标区只读；改档位必须走周期编辑并留检查点 |
| v10 迁移写错 | 老库损坏 | 迁移在单事务内；上线前用真实库副本跑一次升级并 `PRAGMA quick_check` |

回滚策略：`day_types` / `day_type` / `flags` / 三个新列全部可为空或带默认值，回退到 v9 代码不读取它们，功能降级为 M4 形态，数据不丢。

---

## 12. 待定项（需人工决定）

| # | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 日类型是否需要细分「健身房 A / B」？ | 改枚举 = 改迁移 | 不细分。A/B 是内容，不是负荷；负荷只由上面的 7 类决定 |
| Q2 | 称重频率保持周三/六/日 3 次，还是改每天？ | 决定「周均重」能不能显示 | 保持 3 次，界面显示采样数；想改成每天是个人习惯问题，不改 schema |
| Q3 | 周期起止是否沿用 2026-11-16 → 2027-01-18？ | 决定检查点落在第几周 | 沿用，检查点按 W1/W2/W4/W6/W9 派生，不单独存表 |
| Q4 | 体脂 12% 是否仍是验收目标？ | ±3% 误差下不可判 | 降级为参考值；主判据改为腰围 + 周均重趋势 |
| Q5 | 熔断后「周期顺延」顺延几周？ | 需要一条规则 | 顺延 2 周，并在周期条显示新的结束日 |
| Q6 | 是否保留 `workout_plans.schedule` 的内容文本 | 决定 PlanEditor 是两列还是一列 | 保留，作为当天动作说明；类型与说明分离 |

Q1、Q2 必须在 C1 前定；其余可在 C2 期间定。
