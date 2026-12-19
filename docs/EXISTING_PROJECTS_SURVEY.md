# 同类现成项目调研报告 (Existing Projects Survey)

在设计 `human_benchmark` 之前，我们系统调研了国内外针对 **AI / 机器学习 / 强化学习 / LLM / 具身智能** 的能力评测、面试题库与自适应测试（CAT）开源/商业项目。结论是：**当前生态呈现明显割裂**——有高质量静态题库，也有独立心理测量算法库，但缺乏一个**面向前沿 AI 科研与工程、零门槛静态可复用、具备防猜校准与先修图谱传播能力**的开源互动诊断平台。

## 1. 三类代表性项目对比

| 类别 | 代表项目 / 平台 | 核心优势 | 局限性（本项目要解决的问题） |
| :--- | :--- | :--- | :--- |
| **商业闭源 AI 技能测评** | **Workera.ai**（吴恩达团队孵化） | 细粒度技能本体 + IRT/CAT 计算机化自适应测试，20–30 分钟精准定位 ML/Data 能力边界 | 闭源且仅面向 B2B 企业；缺乏前沿具身智能（VLA / Action Chunking / $\pi_0$ / Sim-to-Real）、物理世界模型与 LLM RL 后训练（GRPO / RLVR / MLA）深度 |
| **开源面试与领域题库** | [`WinstonJQ/embodied-interview-qa`](https://github.com/WinstonJQ/embodied-interview-qa)、[`Dld0621/Embodied-AI-Zero-to-Hero`](https://github.com/Dld0621/Embodied-AI-Zero-to-Hero)、[`datawhalechina/dive-into-embodied-ai`](https://github.com/datawhalechina/dive-into-embodied-ai)、[`llmgenai/LLMInterviewQuestions`](https://github.com/llmgenai/LLMInterviewQuestions)、[`ombharatiya/AI-Engineer-Interview-Questions`](https://github.com/ombharatiya/AI-Engineer-Interview-Questions)、[`WeThinkIn/AIGC-Interview-Book`](https://github.com/WeThinkIn/AIGC-Interview-Book) | 题量丰富、更新紧跟前沿（PPO/SAC/Offline RL、ACT/Diffusion Policy/$\pi_0$、RLHF/DPO/GRPO 等） | 纯静态 Markdown 问答阅读，极易产生**「看答案以为自己会」（Recognition ≠ Mastery）**的错觉；缺乏交互防猜、自适应剪枝、结构化能力边界图谱与同学间定量对比 |
| **开源心理测量 / CAT 引擎与 Quiz 原型** | [`condecon/adaptivetesting`](https://github.com/condecon/adaptivetesting)、[`bigdata-ustc/EduCAT`](https://github.com/bigdata-ustc/EduCAT)、[`hicsail/opencat-pro`](https://github.com/hicsail/opencat-pro)、[`aflah02/Humans-v-s-LLM-Benchmarks`](https://github.com/aflah02/Humans-v-s-LLM-Benchmarks) | 提供了严谨的贝叶斯 IRT/CAT 算法、认知诊断模型（CDM）或轻量人类 vs LLM Trivia 互动原型 | 仅提供底层算法库或通识 Trivia，没有科研级 AI 先修知识图谱 DAG、PyTorch 代码找 Bug / 实验病理排障题型、置信度校准机制与现代前端复用体验 |

## 2. `human_benchmark` 的差异化定位

1. **知识图谱驱动（56 个叶子节点 + 跨领域先修 DAG）**：将数学/代码手撕、ML/DL 基础、LLM/VLM、强化学习、生成与世界模型、具身智能、AI Infra 编织成严格无环的先修依赖图。
2. **反「看答案以为会」的四象限校准**：每题强制搭配 **3 级置信度自评**（很有把握 / 不太确定 / 纯靠蒙的）与 **「完全不会 / 诚实跳过」** 按钮，明确区分：
   - 扎实掌握区（实测 / 高阶印证）
   - 疑似蒙对 / 概念模糊区
   - 明确盲区 / 高危认知误区（高把握答错）
   - 尚未探测区
3. **科研 + 算法工程复合题型**：同时包含单选辨析、多选全检、PyTorch 代码找 Bug（`code_debug`）与真实实验日志排障（`scenario_diagnosis`），覆盖 L1–L5 难度梯度。
4. **纯前端零成本复用 + 人机协同迭代闭环**：
   - 支持 GitHub Pages / Vercel 一键静态部署；
   - 支持 `?seed=LAB-2026&count=35` 同卷对标链接与多同学档案 JSON 雷达叠加；
   - 内置单题实时吐槽标记与「导出 AI 考卷优化反馈包」功能，可不断把评测结果喂回 AI Agent 扩题、修歧义、做变式二次核验。
