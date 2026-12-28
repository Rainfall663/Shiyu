# 师遇项目文档

本目录保存师遇的产品定义、开发计划、设计参考、验收证据和质量口径。源码位于仓库根目录的 [`src/`](../src)，接口契约位于 [`contracts/`](../contracts)。

## 核心依据

- [产品需求文档（PRD）](product/prd.md)：当前业务规则、数据范围与验收约束。
- [Epic & Stories](product/epic-stories.md)：V1 范围、Story 验收标准与实施状态。

## 开发计划与执行

- [开发文档索引](planning/development-index.md)：计划文档、契约和证据的统一入口。
- [开发前置工作清单](planning/development-prerequisites.md)：P-01 至 P-16 的状态及验收证据。
- [开发顺序与执行手册](planning/development-runbook.md)：阶段顺序、Story 流程和质量门禁。

## 设计参考

- [设计文档与版本基线](design/README.md)：设计文档清单、适用版本和与现行实现的差异。
- [架构图](design/diagrams)：架构图集 HTML 文件。

## 验收证据

- [证据目录说明](evidence/README.md)：目录约定、文件命名和证据完整性要求。

## 工程质量

- [质量与可靠性度量口径](quality/metrics.md)：可用性、错误率、恢复能力、变更质量和测试覆盖指标。
- [质量与可靠性报告模板](quality/quality-report-template.md)：阶段质量报告的填写结构。

## 阅读顺序

1. 先读 PRD 和 Epic & Stories，确认范围与业务规则。
2. 通过开发文档索引查阅前置清单、执行手册和接口契约。
3. 需要了解早期设计时阅读设计基线说明，不把历史方案直接当作现行实现。
4. 以 `src/`、契约和可复核证据判断当前进度；历史文档中的旧路径和旧状态不再作为仓库导航依据。
