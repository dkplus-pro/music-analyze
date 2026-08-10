import { useMemo, useRef, useState } from "react";

import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient
} from "@tanstack/react-query";

import {
  MusicApi,
  type AudioWaveform,
  type ImportSessionSnapshot,
  type MusicFilters,
  type MusicTrack
} from "./api";
import { useInterfaceStore } from "./store";

const emotionOptions = [
  "Calm",
  "Warm",
  "Hopeful",
  "Nostalgic",
  "Melancholic",
  "Sad",
  "Tense",
  "Dark",
  "Epic",
  "Dreamy"
];

export function App({ apiBaseUrl = "/api" }: { apiBaseUrl?: string }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <MusicLibrary apiBaseUrl={apiBaseUrl} />
    </QueryClientProvider>
  );
}

function MusicLibrary({ apiBaseUrl }: { apiBaseUrl: string }) {
  const api = useMemo(() => new MusicApi(apiBaseUrl), [apiBaseUrl]);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [emotion, setEmotion] = useState("");
  const [narrative, setNarrative] = useState("");
  const [cinematicStyle, setCinematicStyle] = useState("");
  const [minCinematicScore, setMinCinematicScore] = useState("");
  const [minDialogueFriendly, setMinDialogueFriendly] = useState("");
  const [status, setStatus] = useState("");
  const [trajectory, setTrajectory] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<ImportSessionSnapshot | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const selectedTrackId = useInterfaceStore((state) => state.selectedTrackId);
  const setSelectedTrackId = useInterfaceStore((state) => state.setSelectedTrackId);
  const importPanelOpen = useInterfaceStore((state) => state.importPanelOpen);
  const setImportPanelOpen = useInterfaceStore((state) => state.setImportPanelOpen);

  const filters: MusicFilters = {
    cinematicStyle,
    minCinematicScore,
    minDialogueFriendly,
    narrative,
    primaryEmotion: emotion,
    search,
    status,
    trajectory
  };
  const musicQuery = useQuery({
    queryFn: () => api.listMusic(filters),
    queryKey: ["music", filters],
    refetchInterval: (query) =>
      query.state.data?.items.some((track) => hasActiveAnalysis(track.analysisStatus))
        ? 2_000
        : false
  });
  const jobsQuery = useQuery({
    queryFn: () => api.listJobs(),
    queryKey: ["analysis-jobs"],
    refetchInterval: (query) =>
      query.state.data?.some((job) => hasActiveAnalysis(job.status)) ? 2_000 : false
  });
  const feishuQuery = useQuery({
    queryFn: () => api.feishuStatus(),
    queryKey: ["feishu-status"]
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["music"] }),
      queryClient.invalidateQueries({ queryKey: ["analysis-jobs"] }),
      queryClient.invalidateQueries({ queryKey: ["feishu-status"] })
    ]);
  };

  const retryMutation = useMutation({
    mutationFn: api.retry.bind(api),
    onError: (error) => setNotice(error instanceof Error ? error.message : "重试失败"),
    onSuccess: async () => {
      setNotice("已重新提交分析任务。");
      await refresh();
    }
  });
  const analyzeMutation = useMutation({
    mutationFn: api.analyze.bind(api),
    onError: (error) => setNotice(error instanceof Error ? error.message : "分析任务创建失败"),
    onSuccess: async () => {
      setNotice("分析任务已加入队列。");
      await refresh();
    }
  });
  const batchAnalyzeMutation = useMutation({
    mutationFn: () => api.batchAnalyze(tracks.map((track) => track.id)),
    onError: (error) => setNotice(error instanceof Error ? error.message : "批量分析任务创建失败"),
    onSuccess: async (result) => {
      setNotice(`已将 ${result.queued} 首音乐加入分析队列。`);
      await refresh();
    }
  });
  const feishuMutation = useMutation({
    mutationFn: () => api.syncFeishu(),
    onError: (error) => setNotice(error instanceof Error ? error.message : "飞书同步失败"),
    onSuccess: async (result) => {
      setNotice(
        `飞书同步完成：新增 ${result.created}，更新 ${result.updated}，跳过 ${result.skipped}，失败 ${result.failed}。`
      );
      await refresh();
    }
  });
  const createFeishuLibraryMutation = useMutation({
    mutationFn: () => api.createFeishuLibrary(),
    onError: (error) => setNotice(error instanceof Error ? error.message : "飞书音乐库创建失败"),
    onSuccess: async () => {
      setNotice("飞书音乐库已创建，可以开始同步。");
      await refresh();
    }
  });
  const importMutation = useMutation({
    mutationFn: (files: File[]) => api.importFiles(files, setImportProgress),
    onError: (error) => setNotice(error instanceof Error ? error.message : "导入失败"),
    onSuccess: async (result) => {
      setNotice(
        result.counts.duplicate > 0 && result.counts.imported === 0
          ? "已存在：该音乐的内容哈希已在资料库中。"
          : "已导入：音频正在等待分析。"
      );
      await refresh();
    }
  });

  const tracks = musicQuery.data?.items ?? [];
  const selectedTrack = tracks.find((track) => track.id === selectedTrackId) ?? null;
  const jobsByTrack = new Map((jobsQuery.data ?? []).map((job) => [job.trackId, job]));
  const importFiles = (files: FileList | null) => {
    const audioFiles = Array.from(files ?? []).filter(isSupportedAudioFile);
    if (audioFiles.length === 0) {
      setNotice("未找到可导入的音频文件。支持 MP3、WAV、FLAC、M4A、AAC、OGG。");
      return;
    }
    importMutation.mutate(audioFiles);
  };

  return (
    <main className="workstation">
      <aside className="rail" aria-label="主导航">
        <div className="mark" aria-hidden="true">
          AM
        </div>
        <div className="rail-line" />
        <p className="rail-label">
          CUE
          <br />
          LIBRARY
        </p>
        <p className="rail-foot">
          LOCAL
          <br />
          01—V1
        </p>
      </aside>

      <section className="content">
        <header className="masthead">
          <div>
            <p className="overline">Cinematic audio catalog / local workstation</p>
            <h1>音乐管理</h1>
          </div>
          <div className="system-light">
            <span />
            服务在线
          </div>
        </header>

        <section className="control-deck" aria-label="音乐筛选和导入">
          <label className="search-field">
            <span>检索</span>
            <input
              aria-label="搜索音乐"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="名称、文件名、情绪…"
            />
          </label>
          <label className="select-field">
            <span>情绪</span>
            <select
              aria-label="按情绪筛选"
              value={emotion}
              onChange={(event) => setEmotion(event.target.value)}
            >
              <option value="">全部</option>
              {emotionOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            <span>Narrative</span>
            <select
              aria-label="按叙事筛选"
              value={narrative}
              onChange={(event) => setNarrative(event.target.value)}
            >
              <option value="">全部</option>
              {narrativeOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            <span>Cinematic</span>
            <select
              aria-label="按电影风格筛选"
              value={cinematicStyle}
              onChange={(event) => setCinematicStyle(event.target.value)}
            >
              <option value="">全部</option>
              {cinematicStyleOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            <span>分析状态</span>
            <select
              aria-label="按分析状态筛选"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">全部</option>
              <option value="NONE">未分析</option>
              <option value="QUEUED">排队中</option>
              <option value="COMPLETED">已完成</option>
              <option value="FAILED">失败</option>
            </select>
          </label>
          <div className="control-actions">
            <button
              className="outline-button"
              disabled={tracks.length === 0 || batchAnalyzeMutation.isPending}
              type="button"
              onClick={() => batchAnalyzeMutation.mutate()}
            >
              批量分析
            </button>
            {feishuQuery.data?.canCreate ? (
              <button
                className="outline-button"
                disabled={createFeishuLibraryMutation.isPending}
                type="button"
                onClick={() => createFeishuLibraryMutation.mutate()}
              >
                创建飞书库
              </button>
            ) : null}
            <button
              className="outline-button"
              disabled={!feishuQuery.data?.configured || feishuMutation.isPending}
              title={
                feishuQuery.data?.configured
                  ? "同步当前资料库"
                  : "请先配置 FEISHU_APP_ID、FEISHU_APP_SECRET、FEISHU_APP_TOKEN、FEISHU_TABLE_ID"
              }
              type="button"
              onClick={() => feishuMutation.mutate()}
            >
              同步飞书
            </button>
            <button
              className="solid-button"
              type="button"
              onClick={() => setImportPanelOpen(!importPanelOpen)}
            >
              导入音乐
            </button>
          </div>
        </section>

        <p className="feishu-state">
          飞书：
          {feishuQuery.data?.configured
            ? `已连接 · 已同步 ${feishuQuery.data.synced} 首${feishuQuery.data.lastSyncedAt ? ` · 最近 ${formatDate(feishuQuery.data.lastSyncedAt)}` : ""}`
            : "未配置（本地资料库仍可正常使用）"}
        </p>

        <section className="advanced-filters" aria-label="剪辑筛选">
          <span>剪辑筛选</span>
          <label className="select-field">
            <span>最低电影感</span>
            <select
              aria-label="最低电影感"
              value={minCinematicScore}
              onChange={(event) => setMinCinematicScore(event.target.value)}
            >
              <option value="">不限</option>
              {scoreThresholds.map((score) => (
                <option key={score} value={score}>
                  {score}+
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            <span>最低对白友好</span>
            <select
              aria-label="最低对白友好"
              value={minDialogueFriendly}
              onChange={(event) => setMinDialogueFriendly(event.target.value)}
            >
              <option value="">不限</option>
              {scoreThresholds.map((score) => (
                <option key={score} value={score}>
                  {score}+
                </option>
              ))}
            </select>
          </label>
          <label className="select-field">
            <span>Trajectory</span>
            <select
              aria-label="按发展轨迹筛选"
              value={trajectory}
              onChange={(event) => setTrajectory(event.target.value)}
            >
              <option value="">全部</option>
              {trajectoryOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </section>

        {importPanelOpen ? (
          <section className="import-panel" aria-label="导入音乐面板">
            <div>
              <p className="overline">Managed import</p>
              <h2>将声音带入资料库</h2>
              <p>
                支持 MP3、WAV、FLAC、M4A、AAC、OGG。系统会复制文件、识别元数据并以内容哈希去重。
              </p>
            </div>
            <div className="import-actions">
              <label className="file-drop">
                <input
                  aria-label="导入音频"
                  accept={audioAccept}
                  multiple
                  type="file"
                  onChange={(event) => {
                    importFiles(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
                <span>选择音频文件</span>
                <small>拖入或选择一个或多个文件</small>
              </label>
              <input
                accept={audioAccept}
                aria-label="导入音频文件夹"
                className="visually-hidden"
                multiple
                ref={(node) => {
                  folderInputRef.current = node;
                  if (node) {
                    node.setAttribute("directory", "");
                    node.setAttribute("webkitdirectory", "");
                  }
                }}
                type="file"
                onChange={(event) => {
                  importFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
              <button
                className="folder-button"
                type="button"
                onClick={() => folderInputRef.current?.click()}
              >
                选择文件夹
              </button>
            </div>
          </section>
        ) : null}

        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        {importProgress ? <ImportProgress snapshot={importProgress} /> : null}

        <section className="library" aria-label="音乐资料库">
          <div className="library-head">
            <span>资料库</span>
            <strong>{musicQuery.data?.total ?? 0} 个音轨</strong>
          </div>
          {musicQuery.isError ? (
            <p className="error-message">{errorMessage(musicQuery.error)}</p>
          ) : null}
          <div className="track-table" role="table" aria-label="音乐列表">
            <div className="track-row table-labels" role="row">
              <span>音轨</span>
              <span>时长</span>
              <span>BPM / Key</span>
              <span>情绪 / 叙事</span>
              <span>电影感</span>
              <span>Trajectory</span>
              <span>状态</span>
              <span>操作</span>
            </div>
            {tracks.map((track, index) => (
              <TrackRow
                key={track.id}
                index={index + 1}
                jobId={jobsByTrack.get(track.id)?.id}
                onAnalyze={() => analyzeMutation.mutate(track.id)}
                onRetry={(jobId) => retryMutation.mutate(jobId)}
                onSelect={() => setSelectedTrackId(track.id)}
                track={track}
              />
            ))}
            {!musicQuery.isLoading && tracks.length === 0 ? (
              <p className="empty-state">尚未导入音乐。选择文件后，资料库会在这里生长。</p>
            ) : null}
          </div>
        </section>
      </section>

      <TrackInspector api={api} onClose={() => setSelectedTrackId(null)} track={selectedTrack} />
    </main>
  );
}

function TrackRow({
  index,
  jobId,
  onAnalyze,
  onRetry,
  onSelect,
  track
}: {
  index: number;
  jobId?: string;
  onAnalyze: () => void;
  onRetry: (jobId: string) => void;
  onSelect: () => void;
  track: MusicTrack;
}) {
  const emotion = track.manualPrimaryEmotion ?? track.primaryEmotion ?? "—";
  return (
    <div className="track-row" role="row">
      <button className="track-name" type="button" onClick={onSelect}>
        <em>{String(index).padStart(2, "0")}</em>
        <span>
          {track.title}
          <small>{track.format.toUpperCase()}</small>
        </span>
      </button>
      <span>{formatDuration(track.durationMs)}</span>
      <span>
        <b>{formatBpm(track.bpm)}</b>
        <small>
          {[track.musicalKey, track.musicalMode].filter(Boolean).join(" ") || "等待提取"}
        </small>
      </span>
      <span>
        <b>{emotion}</b>
        <small>{track.narrativeFunctions?.join(" · ") || "等待分析"}</small>
      </span>
      <span className="score">{track.cinematicScore ? `${track.cinematicScore}/10` : "—"}</span>
      <span>
        <small>{track.trajectory || "等待分析"}</small>
      </span>
      <span>
        <StatusBadge status={track.analysisStatus} />
      </span>
      <span className="row-actions">
        {track.analysisStatus === "FAILED" && jobId ? (
          <button type="button" onClick={() => onRetry(jobId)}>
            重新尝试
          </button>
        ) : (
          <button type="button" onClick={onAnalyze}>
            重新分析
          </button>
        )}
      </span>
    </div>
  );
}

function ImportProgress({ snapshot }: { snapshot: ImportSessionSnapshot }) {
  const percentage =
    snapshot.counts.total === 0
      ? 0
      : Math.round((snapshot.counts.completed / snapshot.counts.total) * 100);
  return (
    <section className="import-progress" aria-label="导入进度">
      <div>
        <span>导入音乐</span>
        <strong>{percentage}%</strong>
      </div>
      <div
        aria-valuemax={snapshot.counts.total}
        aria-valuemin={0}
        aria-valuenow={snapshot.counts.completed}
        className="progress-bar"
        role="progressbar"
      >
        <i style={{ width: `${percentage}%` }} />
      </div>
      <p>
        {snapshot.counts.completed} / {snapshot.counts.total} · 已导入 {snapshot.counts.imported} ·
        已跳过 {snapshot.counts.duplicate} · 失败 {snapshot.counts.failed}
      </p>
      {snapshot.files?.length ? (
        <ul className="import-file-list">
          {snapshot.files.slice(-4).map((file) => (
            <li key={file.clientId}>
              <span>
                {file.status === "IMPORTED" || file.status === "DUPLICATE"
                  ? "✓"
                  : file.status === "FAILED"
                    ? "×"
                    : "⟳"}
              </span>
              {file.name}
              <small>{file.errorMessage ?? file.status}</small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function TrackInspector({
  api,
  onClose,
  track
}: {
  api: MusicApi;
  onClose: () => void;
  track: MusicTrack | null;
}) {
  const queryClient = useQueryClient();
  const updateMutation = useMutation({
    mutationFn: ({ id, primaryEmotion }: { id: string; primaryEmotion: string }) =>
      api.updateTrack(id, { manualPrimaryEmotion: primaryEmotion }),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ["music"] })
  });
  const waveformQuery = useQuery({
    enabled: track !== null,
    queryFn: async () => {
      if (!track) throw new Error("No music track selected");
      return api.waveform(track.id);
    },
    queryKey: ["waveform", track?.id]
  });
  if (!track) return null;
  return (
    <aside className="inspector" aria-label="音轨详情">
      <button className="close-button" type="button" onClick={onClose} aria-label="关闭详情">
        ×
      </button>
      <p className="overline">Cue card / {track.format.toUpperCase()}</p>
      <h2>{track.title}</h2>
      <audio controls src={api.audioUrl(track.id)} />
      <WaveformTimeline segments={track.segments ?? []} waveform={waveformQuery.data} />
      <dl>
        <div>
          <dt>BPM / Key</dt>
          <dd>
            {formatBpm(track.bpm)} ·{" "}
            {[track.musicalKey, track.musicalMode].filter(Boolean).join(" ") || "等待提取"}
          </dd>
        </div>
        <div>
          <dt>主情绪</dt>
          <dd>{track.manualPrimaryEmotion ?? track.primaryEmotion ?? "尚未分析"}</dd>
        </div>
        <div>
          <dt>Narrative</dt>
          <dd>{track.narrativeFunctions?.join(" / ") || "—"}</dd>
        </div>
        <div>
          <dt>Cinematic</dt>
          <dd>{track.cinematicScore ? `${track.cinematicScore} / 10` : "—"}</dd>
        </div>
        <div>
          <dt>Trajectory</dt>
          <dd>{track.trajectory ?? "—"}</dd>
        </div>
        <div>
          <dt>对白 / 蒙太奇</dt>
          <dd>
            {formatScore(track.dialogueFriendly)} / {formatScore(track.montageFriendly)}
          </dd>
        </div>
        <div>
          <dt>乐器 / 质感</dt>
          <dd>
            {track.instrumentation?.join(" / ") || "—"}
            <small>{track.textures?.join(" / ") || ""}</small>
          </dd>
        </div>
        <div>
          <dt>推荐场景</dt>
          <dd>{track.recommendedScenes?.join(" / ") || "—"}</dd>
        </div>
      </dl>
      <label className="select-field edit-field">
        <span>人工主情绪覆盖</span>
        <select
          aria-label="人工主情绪覆盖"
          defaultValue={track.manualPrimaryEmotion ?? ""}
          onChange={(event) => {
            if (event.target.value)
              updateMutation.mutate({ id: track.id, primaryEmotion: event.target.value });
          }}
        >
          <option value="">使用 AI 判断</option>
          {emotionOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    </aside>
  );
}

function WaveformTimeline({
  segments,
  waveform
}: {
  segments: MusicTrack["segments"];
  waveform?: AudioWaveform;
}) {
  if (!waveform) return <p className="waveform-empty">正在读取波形…</p>;
  const durationMs = waveform.durationMs || 1;
  return (
    <section className="waveform" aria-label="音频波形">
      <svg aria-label="波形图" preserveAspectRatio="none" viewBox="0 0 180 44">
        {waveform.peaks.map((peak, index) => {
          const x = (index / Math.max(waveform.peaks.length - 1, 1)) * 180;
          const height = Math.max(1, peak * 42);
          return <line key={index} x1={x} x2={x} y1={22 - height / 2} y2={22 + height / 2} />;
        })}
      </svg>
      <div className="cue-markers">
        {segments?.map((segment) => (
          <span
            key={`${segment.type}-${segment.startMs}`}
            style={{ left: `${Math.min(100, (segment.startMs / durationMs) * 100)}%` }}
            title={segment.description}
          >
            {segment.type}
          </span>
        ))}
      </div>
    </section>
  );
}

function StatusBadge({ status }: { status: MusicTrack["analysisStatus"] }) {
  const labels: Record<MusicTrack["analysisStatus"], string> = {
    AI_ANALYZING: "分析中",
    COMPLETED: "已完成",
    EXTRACTING: "提取中",
    FAILED: "失败",
    NONE: "未分析",
    QUEUED: "队列中",
    VALIDATING: "校验中"
  };
  return <span className={`status status-${status.toLowerCase()}`}>{labels[status]}</span>;
}

function formatDuration(milliseconds: number | null) {
  if (!milliseconds) return "—";
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatBpm(bpm: number | null | undefined) {
  return bpm ? `${Math.round(bpm)} BPM` : "—";
}

function formatScore(score: number | null | undefined) {
  return score ? `${score}/10` : "—";
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "无法读取音乐资料库";
}

function hasActiveAnalysis(status: MusicTrack["analysisStatus"] | "NONE") {
  return (
    status === "QUEUED" ||
    status === "EXTRACTING" ||
    status === "AI_ANALYZING" ||
    status === "VALIDATING"
  );
}

const audioAccept =
  "audio/mpeg,audio/wav,audio/flac,audio/mp4,audio/aac,audio/ogg,.mp3,.wav,.flac,.m4a,.aac,.ogg";
const supportedAudioExtensions = new Set(["mp3", "wav", "flac", "m4a", "aac", "ogg"]);
const narrativeOptions = [
  "Opening",
  "Atmosphere",
  "Discovery",
  "Wonder",
  "Reflection",
  "Memory",
  "Connection",
  "Romance",
  "Build",
  "Suspense",
  "Tension",
  "Conflict",
  "Reveal",
  "Loss",
  "Climax",
  "Triumph",
  "Resolution",
  "Ending"
];
const cinematicStyleOptions = [
  "Minimal Cinematic",
  "Emotional Cinematic",
  "Ambient Cinematic",
  "Orchestral Cinematic",
  "Hybrid Cinematic",
  "Epic Cinematic",
  "Dark Cinematic",
  "Suspense Cinematic",
  "Documentary",
  "Drama",
  "Neo-Classical",
  "Trailer",
  "Soundscape"
];
const trajectoryOptions = [
  "Flat",
  "Slow Build",
  "Fast Build",
  "Build → Climax",
  "Build → Climax → Resolve",
  "Wave",
  "Multiple Peaks",
  "Drop → Rebuild",
  "Continuous Rise",
  "Continuous Fall"
];
const scoreThresholds = [5, 7, 8, 9];

function isSupportedAudioFile(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension !== undefined && supportedAudioExtensions.has(extension);
}
