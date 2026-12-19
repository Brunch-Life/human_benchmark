import React from 'react';
import { BookOpenCheck, X } from 'lucide-react';

interface SurveyMethodologyModalProps {
  open: boolean;
  onClose: () => void;
}

export const SurveyMethodologyModal: React.FC<SurveyMethodologyModalProps> = ({
  open,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">
              同类现成项目调研与本项目评测方法论
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-5 text-xs leading-relaxed text-slate-700">
          <section>
            <h3 className="text-sm font-bold text-slate-900 mb-2">
              一、现成类似项目调研对比
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="p-2.5 border-b border-slate-200 font-semibold">类别</th>
                    <th className="p-2.5 border-b border-slate-200 font-semibold">代表项目</th>
                    <th className="p-2.5 border-b border-slate-200 font-semibold">优势</th>
                    <th className="p-2.5 border-b border-slate-200 font-semibold">局限性</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="p-2.5 font-semibold text-slate-800">商业闭源 AI 测评</td>
                    <td className="p-2.5">Workera.ai (吴恩达团队孵化)</td>
                    <td className="p-2.5">细粒度技能本体 + IRT/CAT 自适应测试，20-30 分钟定位能力边界</td>
                    <td className="p-2.5">闭源仅面向 B2B；缺乏前沿具身智能 (VLA/π0/Sim2Real)、世界模型与 GRPO/MLA 深度</td>
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-slate-800">开源具身/LLM 面试题库</td>
                    <td className="p-2.5 font-mono text-[11px]">
                      WinstonJQ/embodied-interview-qa, Embodied-AI-Zero-to-Hero, llmgenai/LLMInterviewQuestions, WeThinkIn/AIGC-Interview-Book
                    </td>
                    <td className="p-2.5">内容覆盖极全（PPO/SAC/ACT/Diffusion Policy/π0/RLHF/DPO/GRPO）</td>
                    <td className="p-2.5">纯静态 Markdown 问答，易产生「看答案以为会」错觉；无防猜、无自适应剪枝、无可对比画像</td>
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-slate-800">开源 CAT 引擎/小游戏</td>
                    <td className="p-2.5 font-mono text-[11px]">
                      condecon/adaptivetesting, bigdata-ustc/EduCAT, hicsail/opencat-pro, Humans-v-s-LLM-Benchmarks
                    </td>
                    <td className="p-2.5">提供贝叶斯 IRT / 认知诊断算法库或简单 Trivia 交互原型</td>
                    <td className="p-2.5">仅有算法引擎或通识题，缺少科研级 AI 先修 DAG、代码排错题、置信度校准与同学对标 UX</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-bold text-slate-900 mb-2">
              二、Human Benchmark 核心设计原理
            </h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>置信度校准三态判定：</strong>每次提交同时记录「很有把握 / 不太确定 / 纯靠蒙的」，并提供「完全不会 / 诚实跳过」。低把握答对记为<strong>疑似蒙对预警</strong>，高把握答错记为<strong>高危认知误区</strong>，零噪声污染图谱。
              </li>
              <li>
                <strong>2PL-CAT 贝叶斯更新 + DAG 信念传播：</strong>56 个叶子考点组成跨 7 大领域的有向无环图 (DAG)。高把握攻克 L3+ 高阶节点会向 1–2 跳先修节点传递正置信并降低不确定度；低/中难度失分则会向后继节点传递预警并触发<strong>前置根因下探</strong>。
              </li>
              <li>
                <strong>四象限边界划分：</strong>自动区分「扎实掌握区」「疑似蒙对 / 概念模糊区」「明确盲区 / 高危误区」「尚未探测区」，支持点击节点查看上下游并一键深潜。
              </li>
              <li>
                <strong>可复现同卷对标与迭代闭环：</strong>基于 FNV-1a + Mulberry32 确定性种子生成完全一致的考卷发给同学对比；作答中的吐槽标记与错题可一键导出为 JSON 反馈包（绝不包含 API Key）喂给 AI 持续进化题库。
              </li>
            </ul>
          </section>
        </div>

        <div className="mt-5 flex justify-end border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
};
