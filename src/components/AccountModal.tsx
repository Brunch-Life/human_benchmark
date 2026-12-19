import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  FolderSync,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { isFileSystemSyncSupported } from '../engine/accountSync';
import {
  buildFullProfileArchive,
  triggerJsonDownload,
} from '../engine/exportBundle';
import type {
  AccountSession,
  KnownAccountSummary,
  QuestionBankBundle,
  SyncStatus,
  UserProfile,
} from '../types/benchmark';

interface AccountModalProps {
  open: boolean;
  bundle: QuestionBankBundle;
  profile: UserProfile;
  accountSession: AccountSession;
  knownAccounts: KnownAccountSummary[];
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: string | null;
  syncFileName: string | null;
  onLoginCloud: (params: {
    userId: string;
    displayName: string;
    token: string;
    gistId?: string;
    mergeGuestProgress: boolean;
  }) => Promise<{ ok: boolean; message: string }>;
  onLoginLocal: (params: {
    userId: string;
    displayName: string;
    mergeGuestProgress: boolean;
  }) => { ok: boolean; message: string };
  onSwitchToGuest: () => void;
  onSyncCloudNow: () => Promise<{ ok: boolean; message: string }>;
  onPullCloudNow: () => Promise<{ ok: boolean; message: string }>;
  onBindNewLocalFile: () => Promise<{ ok: boolean; message: string }>;
  onOpenLocalFile: () => Promise<{ ok: boolean; message: string }>;
  onUnbindLocalFile: () => void;
  onRecalculate: () => { ok: boolean; message: string };
  onImportFullArchive: (rawJson: string) => { ok: boolean; message: string };
  onClose: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  open,
  bundle,
  profile,
  accountSession,
  knownAccounts,
  syncStatus,
  syncError,
  lastSyncedAt,
  syncFileName,
  onLoginCloud,
  onLoginLocal,
  onSwitchToGuest,
  onSyncCloudNow,
  onPullCloudNow,
  onBindNewLocalFile,
  onOpenLocalFile,
  onUnbindLocalFile,
  onRecalculate,
  onImportFullArchive,
  onClose,
}) => {
  const [tab, setTab] = useState<'cloud' | 'local'>('cloud');
  const [userId, setUserId] = useState(
    accountSession.mode === 'user' ? accountSession.userId : 'brunch-life'
  );
  const [displayName, setDisplayName] = useState(
    accountSession.mode === 'user' ? accountSession.displayName : '我'
  );
  const [token, setToken] = useState(accountSession.githubToken ?? '');
  const [gistId, setGistId] = useState(accountSession.gistId ?? '');
  const [mergeGuest, setMergeGuest] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const fsSupported = isFileSystemSyncSupported();

  const handleCloudConnect = async () => {
    setBusy(true);
    setNotice(null);
    const res = await onLoginCloud({
      userId,
      displayName,
      token,
      gistId: gistId.trim() || undefined,
      mergeGuestProgress: mergeGuest,
    });
    setNotice({ ok: res.ok, text: res.message });
    setBusy(false);
  };

  const handleLocalLogin = (uid = userId, name = displayName) => {
    const res = onLoginLocal({
      userId: uid,
      displayName: name,
      mergeGuestProgress: mergeGuest,
    });
    setNotice({ ok: res.ok, text: res.message });
  };

  const handleDownloadFull = () => {
    const archive = buildFullProfileArchive(
      profile,
      bundle,
      accountSession.mode === 'user' ? accountSession.userId : undefined
    );
    const stamp = new Date().toISOString().slice(0, 10);
    const safeName = (
      accountSession.mode === 'user' ? accountSession.userId : profile.displayName || 'guest'
    ).replace(/[^\w\u4e00-\u9fa5-]/g, '_');
    triggerJsonDownload(archive, `human_benchmark_full_archive_${safeName}_${stamp}.json`);
    setNotice({ ok: true, text: '已下载完整博士档案（含全部流水、批注与成长快照，不含任何密钥）。' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-indigo-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                账号系统 & 永久档案（访客隔离）
              </h2>
              <p className="text-[11px] text-slate-500">
                默认访客模式仅存各自浏览器 Cookie，不影响正在答题的同学/师兄
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Mode Status Banner */}
        <div
          className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
            accountSession.mode === 'user'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {accountSession.mode === 'user' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <CloudOff className="h-4 w-4 text-slate-500 shrink-0" />
            )}
            <div>
              <div className="font-bold">
                当前身份：
                {accountSession.mode === 'user'
                  ? `${accountSession.displayName} (${accountSession.userId})`
                  : '访客模式（Cookie 本地保存）'}
              </div>
              <div className="text-[11px] opacity-80">
                {accountSession.mode === 'user' &&
                accountSession.syncProvider === 'github_gist'
                  ? syncStatus === 'syncing'
                    ? '正在同步至私密 GitHub Gist…'
                    : syncStatus === 'error'
                      ? `同步异常：${syncError}`
                      : `云端私密 Gist 已连接${lastSyncedAt ? ` · 上次同步 ${lastSyncedAt.slice(11, 19)}` : ''}`
                  : syncFileName
                    ? `已绑定自动落盘文件：${syncFileName}`
                    : `本地流水 ${profile.history.length} 条 · 快照 ${(profile.milestones ?? []).length} 个`}
              </div>
            </div>
          </div>

          {accountSession.mode === 'user' && (
            <button
              type="button"
              onClick={() => {
                onSwitchToGuest();
                setNotice({ ok: true, text: '已切回独立访客模式，你的个人账号数据已安全隔离。' });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              切回访客模式
            </button>
          )}
        </div>

        {/* Logged-in Cloud Quick Actions */}
        {accountSession.mode === 'user' &&
          accountSession.syncProvider === 'github_gist' &&
          accountSession.gistId && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const res = await onSyncCloudNow();
                  setNotice({ ok: res.ok, text: res.message });
                  setBusy(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Cloud className="h-3.5 w-3.5" />
                立即推送云端
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const res = await onPullCloudNow();
                  setNotice({ ok: res.ok, text: res.message });
                  setBusy(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                从云端重新拉取
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = onRecalculate();
                  setNotice({ ok: res.ok, text: res.message });
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="题库或先修图谱升级后，基于完整历史作答重新计算掌握度"
              >
                按历史流水重算图谱
              </button>
            </div>
          )}

        {/* Tab Selector */}
        <div className="mt-4 flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTab('cloud')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              tab === 'cloud'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="h-3.5 w-3.5 text-indigo-600" />
            云端永久账号 (GitHub 私密 Gist)
          </button>
          <button
            type="button"
            onClick={() => setTab('local')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              tab === 'local'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5 text-teal-600" />
            本地账号 & 硬盘落盘
          </button>
        </div>

        <div className="mt-4 space-y-3 text-xs">
          {tab === 'cloud' ? (
            <>
              <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-indigo-950">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-indigo-600" />
                <p className="leading-relaxed">
                  无需自建后端！档案存入你个人账号下的 <strong>Secret Gist（完全私密，师兄不可见，且自带 Git 版本历史永不丢失）</strong>。
                  Token 仅保存在你当前浏览器，永远不会写入导出文件。
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    账号 ID（英文/数字）
                  </label>
                  <input
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="brunch-life"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    显示昵称
                  </label>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如：具身小陈"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  GitHub Personal Access Token（仅需勾选 <code className="font-mono">gist</code> 权限）
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ghp_... 或 github_pat_..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Gist ID（可选，留空将自动查找或创建你的私密档案）
                </label>
                <input
                  value={gistId}
                  onChange={(e) => setGistId(e.target.value)}
                  placeholder="留空即可自动管理"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-400 focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeGuest}
                  onChange={(e) => setMergeGuest(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                登录时合并当前访客模式下已作答的记录（不勾选则完全隔离）
              </label>

              <button
                type="button"
                disabled={busy || !token.trim() || !userId.trim()}
                onClick={handleCloudConnect}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-40"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                登录 / 创建私密云端档案并开启自动同步
              </button>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    本地账号 ID
                  </label>
                  <input
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="my_phd"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-teal-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    显示昵称
                  </label>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="我"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-teal-500 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeGuest}
                  onChange={(e) => setMergeGuest(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                切换时合并当前访客进度
              </label>

              <button
                type="button"
                disabled={!userId.trim()}
                onClick={() => handleLocalLogin()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                <UserCheck className="h-3.5 w-3.5" />
                启用 / 切换此本地账号（与访客 Cookie 隔离）
              </button>

              {knownAccounts.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    本机已有账号快捷切换
                  </div>
                  {knownAccounts.map((a) => (
                    <button
                      key={a.userId}
                      type="button"
                      onClick={() => handleLocalLogin(a.userId, a.displayName)}
                      className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:bg-slate-50"
                    >
                      <span className="font-semibold text-slate-800">
                        {a.displayName} <span className="font-mono text-slate-400">({a.userId})</span>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {a.syncProvider === 'github_gist' ? '云端 Gist' : '本地'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Direct Disk File Auto-Sync */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <FolderSync className="h-4 w-4 text-teal-600" />
                  实时绑定本地硬盘 JSON 文件（Chrome / Edge 支持）
                </div>
                <p className="text-[11px] text-slate-600">
                  推荐绑定到 <code className="font-mono">human_benchmark/personal_records/my_phd_profile.json</code>（已加入 `.gitignore`，不会公开上传）或你的 iCloud / Obsidian 目录。
                </p>
                {syncFileName ? (
                  <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                    <span className="font-mono text-[11px]">自动落盘中：{syncFileName}</span>
                    <button
                      type="button"
                      onClick={onUnbindLocalFile}
                      className="text-[11px] font-semibold text-rose-700 hover:underline"
                    >
                      断开
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!fsSupported}
                      onClick={async () => {
                        const res = await onBindNewLocalFile();
                        setNotice({ ok: res.ok, text: res.message });
                      }}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                    >
                      新建并绑定同步文件
                    </button>
                    <button
                      type="button"
                      disabled={!fsSupported}
                      onClick={async () => {
                        const res = await onOpenLocalFile();
                        setNotice({ ok: res.ok, text: res.message });
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    >
                      打开已有文件并续存
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Universal Manual Full Backup / Restore */}
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={handleDownloadFull}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Download className="h-3.5 w-3.5" />
              下载完整博士档案 (.json)
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5" />
              从 JSON 恢复完整档案
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const reader = new FileReader();
                  reader.onload = () => {
                    const res = onImportFullArchive(String(reader.result || ''));
                    setNotice({ ok: res.ok, text: res.message });
                  };
                  reader.readAsText(file);
                }
                e.target.value = '';
              }}
            />
          </div>

          {notice && (
            <div
              className={`rounded-xl border p-2.5 text-xs ${
                notice.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {notice.text}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
