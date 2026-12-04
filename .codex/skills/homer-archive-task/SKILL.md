---
name: homer-archive-task
description: Use when Homer receives a request to archive a specific task.
---

# 归档事项

1. 用 `work_inspect` 按 Task ID 核对事项当前状态、用户原授权、已有收尾和在途工作。已归档则结束。恢复办理时先核对原回执及事项状态，避免重复处置。
2. 按需收尾。保留用户原件、正式成果、共享资料和仍有用途的资源，以及待答、待审、待交付或结果未知的操作所依赖的材料。只在已有授权内回收确认归属本事项且已无用途、独有价值和依赖的临时资源。可参照已安装的 `work-cleanup`，必要时沿现有流程派工并核验结果。
3. 必要收尾办妥后调用 `archive_work(taskId)`，按实际回执确认归档。若未决事项影响结案，先保持事项可见，并说明需要解决的具体问题。
