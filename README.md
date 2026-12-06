# 电商用户行为分析与转化异常诊断

基于 2019 年 10–11 月公开电商点击流，解释记录购买金额上涨时会话后段转化为何值得排查。项目将经营分析、小时级诊断、用户分层和策略验证连到同一套可复核口径。

**[打开在线诊断台](https://conversion-diagnostics.rth1.xyz/)** · [Figma Make 原型](https://www.figma.com/make/JLNGEDJ3TaBzvKr2iqxPRQ/Untitled?fullscreen=1) · [诊断台 PRD](deliverables/conversion-diagnostics-prd.docx) · [Power BI 看板](deliverables/ecommerce_analysis.pbix)

![电商转化诊断台经营总览](deliverables/dashboard-preview.png)

## 关键发现

| 问题 | 结果 | 复核材料 |
| --- | --- | --- |
| 11 月记录购买金额为何上涨？ | 较 10 月增长 **19.67%**。月活增加 **673,827 人**，按顺序替换法贡献约 **+5,127 万记录金额**，每买家记录金额由 **662.48** 降至 **623.12**。 | [月度指标](outputs/kpi_monthly.csv)、[金额拆解](outputs/amount_bridge.csv) |
| 转化波动在哪里？ | 同会话有序加购到购买率由 **50.67%** 降至 **37.11%**。发现两段「有加购、零购买记录」窗口，分别为 **37 小时**和 **11 小时**。 | [月度漏斗](outputs/monthly_funnel.csv)、[小时事件](outputs/hourly_events.csv) |
| 这几天对月度指标影响有多大？ | 按首次合格加购日排除 11/14–17 的会话，余下 **443,261 ÷ 931,477 = 47.59%**。重算后与 10 月仍差约 **3.08 个百分点**，成因待核。 | [日级队列](outputs/daily_cart_funnel.csv)、[排除重算](outputs/sensitivity.csv) |
| 哪些用户值得进一步验证？ | 覆盖 **697,470** 位历史买家，用 RFM 规则输出三类运营人群，并用四簇 K-means 辅助观察。LightGBM 测试 ROC-AUC **0.784**，前 10% 得分用户的观察购买率是测试总体的 **4.37 倍**。 | [分层](outputs/segments_summary.csv)、[模型](outputs/model_metrics.csv)、[SHAP](outputs/lightgbm_shap_validation.csv) |

## 项目流程

1. **数据整理与对账**。DuckDB 从 1.10 亿条事件生成 ZSTD Parquet，校验缺失、金额精度、重复购买记录及日月聚合一致性。原始数据来自 [REES46](https://rees46.com/en/datasets) 的[多品类电商数据集](https://www.kaggle.com/datasets/mkechinov/ecommerce-behavior-data-from-multi-category-store)。
2. **经营与转化诊断**。记录购买金额按月活、用户购买率和每买家金额顺序拆解。漏斗按同一会话内严格有序的浏览、加购、购买计算，从月度结果下钻到首个合格加购日队列及事件小时。
3. **运营策略与离线验证**。计算 D1、D7、D30 队列留存和商品结构，做 RFM 分层与购买倾向时间切分。购物车提醒方案采用用户级 1:1 随机分组，按 5% 对 6%、双侧 α=0.05、功效 80% 计划每组 8,158 人。
4. **把排查做成工具**。诊断台支持自选日期、CSV 导入校验、转化和热力图联动、排除重算及核查单。Power BI 五页分别展示经营、漏斗、异常、留存和商品。

两段窗口说明点击流中的购买记录为零。确认采集问题或实际交易下降，需要核对订单与埋点链路。47.59% 是敏感性重算结果。4.37 倍来自离线排序，提醒实验目前完成设计，增量效果需用实际分流数据验证。

## 仓库内容

- [analysis](analysis) 收录 SQL、RFM 与购买倾向模型、购物车提醒实验脚本及依赖。
- [outputs](outputs) 提供用于对账和 BI 的汇总结果。
- [diagnostic](diagnostic) 包含可直接运行的诊断台、HTML 构建脚本和聚合小时数据。
- [deliverables](deliverables) 提供交互 PRD、Power BI 文件、DAX 和页面预览。

## 运行诊断台

下载仓库后用浏览器打开 `diagnostic/index.html`。若修改源码，从仓库根目录执行下面的命令生成新版 HTML。

```bash
python diagnostic/build.py
```

日级 CSV 需要 `cart_day,carted,purchased`。可选小时 CSV 需要 `hour_utc,cart_events,purchase_events`，时间为 UTC 整点。导入后按数据范围重新计算，缺失小时留空。核查单保存在当前浏览器中。在线版可直接用手机浏览器访问。微信内置浏览器可能要求切到系统浏览器。

## 复现 SQL、模型和实验规划

将源数据的 `2019-Oct.csv` 和 `2019-Nov.csv` 放到 `data/raw/`，安装 DuckDB CLI 和 Python。以下命令从仓库根目录运行，示例使用 Bash 或 Git Bash。完整 CSV 不随仓库分发。

```bash
mkdir -p data/raw data/processed database
duckdb -bail database/ecommerce.duckdb -f analysis/ecommerce_project.sql
duckdb -bail database/ecommerce.duckdb -f analysis/ecommerce_full.sql
python -m pip install -r analysis/requirements.txt
python analysis/ecommerce_models.py
python analysis/ab_experiment.py --control 0.05 --mde 0.01
```

在 Power BI Desktop 打开 PBIX 可查看现有报表。刷新时，在数据源设置中将原本的 CSV 路径改成此仓库的 `outputs/`。原始日志、用户级特征和 DuckDB 文件由本地运行生成。公开网页只嵌入日级和小时级计数。
