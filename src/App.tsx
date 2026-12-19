import { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  Bot,
  Compass,
  Database,
  LayoutDashboard,
} from 'lucide-react';
import { useBenchmarkStore } from './store/useBenchmarkStore';
import { DashboardView } from './components/DashboardView';
import { ExamRunnerView } from './components/ExamRunnerView';
import { DiagnosticReportView } from './components/DiagnosticReportView';
import { BankInspectorView } from './components/BankInspectorView';
import { SurveyMethodologyModal } from './components/SurveyMethodologyModal';
import { LLMSettingsModal } from './components/LLMSettingsModal';

type ViewTab = 'dashboard' | 'exam' | 'report' | 'bank';

export default function App() {
  const store = useBenchmarkStore();
  const [tab, setTab] = useState<ViewTab>('dashboard');
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [llmOpen, setLlmOpen] = useState(false);
  const [urlSeed, setUrlSeed] = useState<string | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const seed = params.get('seed');
    if (seed) {
      setUrlSeed(seed);
    }
  }, []);

  const handleStartExam = (opts: Parameters<typeof store.startSession>[0]) => {
    const sess = store.startSession(opts);
    if (sess) setTab('exam');
  };

  const handleDrillNode = (nodeId: string) => {
    const node = store.bundle.nodeMap[nodeId];
    const sess = store.startSession({
      mode: 'targeted_deep_dive',
      targetCount: 3,
      focusNodeIds: [nodeId],
      selectedDomains: node ? [node.domain_id] : undefined,
      feedbackTiming: 'instant',
      allowRepeat: false,
    });
    if (sess) setTab('exam');
  };

  const handleRetestNode = (nodeId: string) => {
    const sess = store.retestNode(nodeId);
    if (sess) setTab('exam');
  };

  const handleDrillQuadrant = (quadrant: 'shaky' | 'blind_spot' | 'unexplored') => {
    const sess = store.startSession({
      mode: 'targeted_deep_dive',
      targetCount: 15,
      selectedQuadrants: [quadrant],
      feedbackTiming: 'instant',
    });
    if (sess) setTab('exam');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => setTab('dashboard')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Compass className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <div className="text-sm font-extrabold tracking-tight text-slate-900">
                Human Benchmark
              </div>
              <div className="text-[10px] font-medium text-slate-500">
                AI 科研与算法工程能力诊断
              </div>
            </div>
          </button>

          <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab('dashboard')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                tab === 'dashboard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">总览</span>
            </button>
            {store.activeSession && (
              <button
                type="button"
                onClick={() => setTab('exam')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  tab === 'exam'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-indigo-700 hover:bg-indigo-50'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                答题中 ({store.activeSession.answeredQuestionIds.length}/
                {store.activeSession.targetCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('report')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                tab === 'report'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">诊断图谱</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('bank')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                tab === 'bank'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">题库</span>
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSurveyOpen(true)}
              className="hidden md:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <BookOpenCheck className="h-3.5 w-3.5 text-indigo-600" />
              调研与原理
            </button>
            <button
              type="button"
              onClick={() => setLlmOpen(true)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                store.llmConfig.enabled && store.llmConfig.apiKey
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
              title="可选 BYOK AI 追问配置"
            >
              <Bot className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {store.llmConfig.enabled && store.llmConfig.apiKey
                  ? 'AI 追问已就绪'
                  : 'AI 追问'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {tab === 'dashboard' && (
          <DashboardView
            bundle={store.bundle}
            profile={store.profile}
            activeSession={store.activeSession}
            peers={store.peers}
            initialSeed={urlSeed}
            onStartExam={handleStartExam}
            onResumeExam={() => setTab('exam')}
            onOpenReport={() => setTab('report')}
            onOpenSurvey={() => setSurveyOpen(true)}
            onUpdateProfileMeta={store.updateProfileMeta}
            onResetProfile={store.resetProfile}
          />
        )}

        {tab === 'exam' && store.activeSession && (
          <ExamRunnerView
            bundle={store.bundle}
            session={store.activeSession}
            critiques={store.profile.critiques}
            llmConfig={store.llmConfig}
            onSubmitAnswer={store.submitAnswer}
            onAdvanceNext={store.advanceNextQuestion}
            onToggleTiming={store.toggleFeedbackTiming}
            onSaveCritique={store.saveCritique}
            onAttachLLMProbe={store.attachLLMProbe}
            onOpenLLMSettings={() => setLlmOpen(true)}
            onPauseToDashboard={() => setTab('dashboard')}
            onFinishEarly={() => {
              store.finishSession();
              setTab('report');
            }}
            onSessionComplete={() => {
              store.finishSession();
              setTab('report');
            }}
          />
        )}

        {tab === 'report' && (
          <DiagnosticReportView
            bundle={store.bundle}
            dag={store.dag}
            profile={store.profile}
            peers={store.peers}
            onDrillNode={handleDrillNode}
            onRetestNode={handleRetestNode}
            onDrillQuadrant={handleDrillQuadrant}
            onSaveMilestone={store.saveMilestone}
            onDeleteMilestone={store.deleteMilestone}
            onImportPeer={store.importPeerProfile}
            onRemovePeer={store.removePeerProfile}
            onImportOwnProfile={store.importOwnProfile}
          />
        )}

        {tab === 'bank' && (
          <BankInspectorView
            bundle={store.bundle}
            critiques={store.profile.critiques}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 text-center text-[11px] text-slate-500">
        Human Benchmark v{store.bundle.ontology.version} · 零服务器存储 · 分数与能力进度仅保存在你自己的浏览器 Cookie 中（多人互不干扰）
      </footer>

      <SurveyMethodologyModal open={surveyOpen} onClose={() => setSurveyOpen(false)} />
      <LLMSettingsModal
        open={llmOpen}
        config={store.llmConfig}
        onSave={store.setLlmConfig}
        onClose={() => setLlmOpen(false)}
      />
    </div>
  );
}
