import JASSUB from 'jassub';
import './style.css';
import { repairMp4EditList } from './mp4-edit-list.js';

const video = document.querySelector('#video');
let canvas = document.querySelector('#subtitle-canvas');
const videoFileInput = document.querySelector('#video-file');
const assFileInput = document.querySelector('#ass-file');
const fontFileInput = document.querySelector('#font-file');
const status = document.querySelector('#status');
const playButton = document.querySelector('#play-button');
const timeline = document.querySelector('#timeline');
const timeDisplay = document.querySelector('#time-display');
const seekForm = document.querySelector('#seek-form');
const seekTime = document.querySelector('#seek-time');
const subtitlesToggle = document.querySelector('#subtitles-toggle');
const fpsSelect = document.querySelector('#fps-select');
const fullscreenButton = document.querySelector('#fullscreen-button');
const playerShell = document.querySelector('#player-shell');

let renderer;
let rendererReady = false;
let loadGeneration = 0;
let fontBytes;
let videoUrl;
let clockBaseMediaTime = 0;
let clockBasePerformanceTime = performance.now();
let lastClockCorrection = 0;
let subtitlesEnabled = true;
let renderDirty = true;
let pendingRender;
let renderInFlight = false;

const FPS_STORAGE_KEY = 'danmaku-fps-limit';
const FPS_CHOICES = ['auto', '30', '60', '120'];
let fpsLimit = 60;
let fpsAccumulator = 0;
let fpsLastFrame = 0;
let manualSubtitleId = 0;
let videoSelectionId = 0;
let loadedFileSize = 0;

const DURATION_ANOMALY_BYTES = 20 * 1024 * 1024;
const DURATION_ANOMALY_SECONDS = 5;

const stats = {
  animationFrames: 0,
  renderRequests: 0,
  completedRenders: 0,
  coalescedRenderRequests: 0,
  renderErrors: 0,
  clockCorrections: 0,
  maxAbsDriftMs: 0,
};

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function describeMediaError(mediaError) {
  if (!mediaError) return '播放器没有给出具体原因。';
  const reasons = {
    1: '播放被中止。',
    2: '读取视频数据失败，文件可能已损坏、被移动或没有读取权限。',
    3: '视频解码失败，文件内容可能损坏。',
    4: '无法播放该文件：编码或容器不受支持，常见于 HEVC/AV1 编码，或 MP4 索引损坏。',
  };
  return reasons[mediaError.code] || `播放器报告未知错误（代码 ${mediaError.code}）。`;
}

function describePlayError(error) {
  const message = error?.message || '';
  if (/end of playback/i.test(message)) {
    return '播放瞬间被判为结束，通常说明这个 MP4 的时长被解析成 0 秒（容器里的编辑列表 elst 损坏），需要无损重封装。';
  }
  if (/call to pause\(\)/i.test(message)) return '播放被暂停操作打断，请重新点击播放。';
  if (error?.name === 'NotSupportedError') return '不支持该视频的编码或容器格式，请确认是 H.264 视频 + AAC 音频的 MP4。';
  if (error?.name === 'NotAllowedError') return '浏览器策略阻止了播放，请再点一次“播放”按钮。';
  if (video.error) return describeMediaError(video.error);
  return message || '未知播放错误。';
}

function durationLooksBroken() {
  const { duration } = video;
  const broken = loadedFileSize >= DURATION_ANOMALY_BYTES
    && (!Number.isFinite(duration) || duration < DURATION_ANOMALY_SECONDS);
  document.body.dataset.videoAnomaly = String(broken);
  return broken;
}

function brokenDurationMessage() {
  const sizeMb = (loadedFileSize / (1024 * 1024)).toFixed(0);
  const seconds = Number.isFinite(video.duration) ? video.duration.toFixed(3) : '未知';
  return `视频索引损坏：文件约 ${sizeMb} MB，但时长只解析出 ${seconds} 秒。这是 MP4 编辑列表（elst）时长为 0 导致的，不是播放器故障；用 FFmpeg 无损重封装即可修复：ffmpeg -ignore_editlist 1 -i 原文件.mp4 -c copy 修复后.mp4`;
}

function syncClock() {
  clockBaseMediaTime = video.currentTime;
  clockBasePerformanceTime = performance.now();
}

function currentMediaTime(now) {
  if (video.paused || video.ended || video.readyState < 3) return video.currentTime;
  return clockBaseMediaTime + ((now - clockBasePerformanceTime) * video.playbackRate) / 1000;
}

function correctClock(now) {
  if (video.paused || video.ended) return;
  if (video.readyState < 3) {
    syncClock();
    return;
  }
  if (now - lastClockCorrection < 250) return;
  lastClockCorrection = now;
  const drift = video.currentTime - currentMediaTime(now);
  stats.maxAbsDriftMs = Math.max(stats.maxAbsDriftMs, Math.abs(drift) * 1000);
  if (Math.abs(drift) > 0.08) {
    syncClock();
    stats.clockCorrections += 1;
  } else {
    clockBaseMediaTime += drift * 0.1;
  }
}

function applySubtitleVisibility() {
  const visible = rendererReady && subtitlesEnabled;
  canvas.style.visibility = visible ? 'visible' : 'hidden';
  document.body.dataset.subtitlesVisible = String(visible);
  renderDirty = true;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '00:00:00';
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return [hours, minutes, remainder].map((part) => String(part).padStart(2, '0')).join(':');
}

function updatePlaybackControls() {
  playButton.textContent = video.paused ? '播放' : '暂停';
  timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
  if (Number.isFinite(video.duration)) {
    timeline.max = String(video.duration);
    timeline.value = String(video.currentTime);
    seekTime.max = String(video.duration);
  }
}

function normalizeSubtitleFonts(content, targetFont = '黑体') {
  let fontColumn = 1;
  const lines = content.split(/\r?\n/).map((line) => {
    if (/^Format:\s*Name\s*,/i.test(line)) {
      const columns = line.slice(line.indexOf(':') + 1).split(',').map((part) => part.trim().toLowerCase());
      const index = columns.indexOf('fontname');
      if (index >= 0) fontColumn = index;
      return line;
    }
    if (/^Style:\s*/i.test(line)) {
      const parts = line.split(',');
      if (fontColumn < parts.length) parts[fontColumn] = targetFont;
      return parts.join(',');
    }
    return line;
  });
  return lines.join('\n').replace(/\\fn[^\\}]*/g, `\\fn${targetFont}`);
}

async function withTimeout(task, ms, label) {
  let timer;
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒）`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const deadRenderers = new WeakSet();
let inflightRenderer;

function killRenderer(instance) {
  if (!instance) return;
  deadRenderers.add(instance);
  try {
    instance._worker?.terminate?.();
  } catch (error) {
    console.warn(`强制终止弹幕渲染器失败：${error.message}`);
  }
  try {
    instance._canvas?.remove?.();
  } catch (error) {
    console.warn(`移除弹幕画布失败：${error.message}`);
  }
}

async function disposeRenderer(instance, ms, label) {
  if (!instance || deadRenderers.has(instance)) return;
  try {
    await withTimeout(instance.destroy(), ms, label);
  } catch (error) {
    console.warn(`${label}未完成，已强制释放：${error.message}`);
    killRenderer(instance);
  }
}

async function loadSubtitles(file) {
  const generation = ++loadGeneration;
  rendererReady = false;
  pendingRender = undefined;
  document.body.dataset.subtitlesReady = 'false';
  if (inflightRenderer) {
    killRenderer(inflightRenderer);
    inflightRenderer = undefined;
  }
  const previousRenderer = renderer;
  renderer = undefined;
  const freshCanvas = canvas.cloneNode(false);
  canvas.replaceWith(freshCanvas);
  canvas = freshCanvas;
  applySubtitleVisibility();
  await disposeRenderer(previousRenderer, 5000, '旧弹幕销毁');

  if (!file) {
    subtitlesToggle.disabled = true;
    setStatus('已卸载弹幕。');
    return;
  }

  let nextRenderer;
  try {
    setStatus('正在初始化 JASSUB…');
    const subContent = normalizeSubtitleFonts(await file.text());
    if (generation !== loadGeneration) return;
    nextRenderer = new JASSUB({
      canvas,
      subContent,
      fonts: fontBytes ? [fontBytes] : [],
      queryFonts: false,
    });
    inflightRenderer = nextRenderer;
    renderer = nextRenderer;
    await withTimeout(nextRenderer.ready, 20000, '弹幕初始化');
    if (inflightRenderer === nextRenderer) inflightRenderer = undefined;
    if (generation !== loadGeneration) {
      killRenderer(nextRenderer);
      return;
    }
    rendererReady = true;
    subtitlesToggle.disabled = false;
    syncClock();
    applySubtitleVisibility();
    document.body.dataset.subtitlesReady = 'true';
    setStatus(`JASSUB 已加载：${file.name}`);
  } catch (error) {
    if (inflightRenderer === nextRenderer) inflightRenderer = undefined;
    if (generation !== loadGeneration) {
      killRenderer(nextRenderer);
      return;
    }
    if (renderer === nextRenderer) renderer = undefined;
    rendererReady = false;
    subtitlesToggle.disabled = true;
    document.body.dataset.subtitlesReady = 'false';
    applySubtitleVisibility();
    killRenderer(nextRenderer);
    setStatus(`弹幕初始化失败：${error.message}。请重新选择弹幕重试。`, true);
    console.error(error);
  }
}

async function tryAutoLoadSubtitle(videoFile, token) {
  if (!window.desktop?.readSiblingSubtitle) return false;
  try {
    const result = await window.desktop.readSiblingSubtitle(videoFile);
    if (!result) return false;
    if (token !== manualSubtitleId) return false;
    const subtitleFile = new File([result.content], result.name, { type: 'text/plain' });
    await loadSubtitles(subtitleFile);
    setStatus(`已自动加载同目录同名弹幕：${result.name}`);
    document.body.dataset.autoSubtitle = 'true';
    return true;
  } catch (error) {
    console.warn(`自动加载同名弹幕失败：${error.message}`);
    document.body.dataset.autoSubtitle = 'false';
    return false;
  }
}

videoFileInput.addEventListener('change', async () => {
  const [file] = videoFileInput.files;
  if (!file) return;
  const token = manualSubtitleId;
  const selection = ++videoSelectionId;
  loadedFileSize = file.size;
  const repaired = await repairMp4EditList(file);
  if (selection !== videoSelectionId) return;
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = URL.createObjectURL(repaired ? repaired.blob : file);
  video.src = videoUrl;
  document.body.dataset.videoReady = 'true';
  document.body.dataset.autoSubtitle = 'pending';
  document.body.dataset.mp4Repaired = String(Boolean(repaired));
  await loadSubtitles(undefined);
  const canAutoLoad = Boolean(window.desktop?.readSiblingSubtitle);
  const repairNote = repaired
    ? `已自动修正 ${repaired.patchedTracks} 条轨道被写坏的时长字段（原文件未修改）；`
    : '';
  setStatus(`视频已加载：${file.name}；${repairNote}${canAutoLoad ? '正在查找同目录同名 ASS…' : '请手动选择弹幕。'}`);
  const loaded = await tryAutoLoadSubtitle(file, token);
  if (!loaded && token === manualSubtitleId) {
    const hint = canAutoLoad ? '未找到同目录同名 ASS，请手动选择弹幕。' : '浏览器模式不支持自动加载，请手动选择弹幕。';
    setStatus(`视频已加载：${file.name}；${repairNote}${hint}`);
  }
});

assFileInput.addEventListener('change', () => {
  manualSubtitleId += 1;
  loadSubtitles(assFileInput.files[0]);
});

fontFileInput.addEventListener('change', async () => {
  const [file] = fontFileInput.files;
  if (!file) return;
  fontBytes = new Uint8Array(await file.arrayBuffer());
  if (assFileInput.files[0]) await loadSubtitles(assFileInput.files[0]);
  else setStatus(`字体已加载：${file.name}`);
});

async function togglePlayback() {
  if (video.paused) {
    try {
      await video.play();
    } catch (error) {
      setStatus(`播放失败：${describePlayError(error)}`, true);
    }
  } else {
    video.pause();
  }
}

playButton.addEventListener('click', () => {
  togglePlayback();
});

timeline.addEventListener('input', () => {
  if (!Number.isFinite(video.duration)) return;
  video.currentTime = Number(timeline.value);
  syncClock();
  renderDirty = true;
});

seekForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const raw = seekTime.value.trim();
  if (!raw) {
    setStatus('请输入跳转时间（秒）。', true);
    return;
  }
  const target = Number(raw);
  if (!Number.isFinite(target) || target < 0 || !Number.isFinite(video.duration) || target > video.duration) {
    setStatus('跳转时间无效。', true);
    return;
  }
  video.currentTime = target;
  syncClock();
  renderDirty = true;
});

function seekBy(deltaSeconds) {
  if (!Number.isFinite(video.duration)) {
    setStatus('视频尚未加载完成，暂时无法跳转。', true);
    return;
  }
  const target = Math.min(Math.max(0, video.currentTime + deltaSeconds), video.duration);
  video.currentTime = target;
  syncClock();
  renderDirty = true;
  const sign = deltaSeconds > 0 ? '+' : '';
  setStatus(`已跳转到 ${formatTime(target)}（${sign}${deltaSeconds} 秒）`);
}

async function toggleFullscreen() {
  if (document.fullscreenElement) {
    await document.exitFullscreen();
  } else {
    await playerShell.requestFullscreen();
  }
}

function reportFullscreenError(error) {
  setStatus(`全屏切换失败：${error.message}`, true);
}

document.addEventListener('fullscreenchange', () => {
  const active = document.fullscreenElement === playerShell;
  fullscreenButton.textContent = active ? '退出全屏' : '全屏';
  document.body.dataset.fullscreen = String(active);
  renderDirty = true;
});

fullscreenButton.addEventListener('click', () => {
  toggleFullscreen().catch(reportFullscreenError);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.fullscreenElement) {
    event.preventDefault();
    document.exitFullscreen().catch(reportFullscreenError);
    return;
  }
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    seekBy(-10);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    seekBy(10);
  } else if (event.key === 'f' || event.key === 'F') {
    event.preventDefault();
    toggleFullscreen().catch(reportFullscreenError);
  } else if (event.key === ' ' || event.code === 'Space') {
    event.preventDefault();
    togglePlayback();
  }
});

function applyFpsSetting(value) {
  const next = FPS_CHOICES.includes(value) ? value : '60';
  fpsLimit = next === 'auto' ? 0 : Number(next);
  fpsSelect.value = next;
  fpsAccumulator = 0;
  fpsLastFrame = 0;
  try {
    localStorage.setItem(FPS_STORAGE_KEY, next);
  } catch {
    // 隐私模式等场景下无法持久化，忽略即可
  }
}

function fpsGate(now, force) {
  if (force) {
    fpsAccumulator = 0;
    fpsLastFrame = now;
    return true;
  }
  if (!fpsLimit) return true;
  if (!fpsLastFrame) {
    fpsLastFrame = now;
    return true;
  }
  fpsAccumulator += now - fpsLastFrame;
  fpsLastFrame = now;
  const interval = 1000 / fpsLimit;
  if (fpsAccumulator >= interval - 0.5) {
    fpsAccumulator = Math.max(0, fpsAccumulator - interval);
    return true;
  }
  return false;
}

const savedFps = (() => {
  try {
    return localStorage.getItem(FPS_STORAGE_KEY);
  } catch {
    return null;
  }
})();
applyFpsSetting(savedFps || '60');
fpsSelect.addEventListener('change', () => applyFpsSetting(fpsSelect.value));

subtitlesToggle.addEventListener('change', () => {
  subtitlesEnabled = subtitlesToggle.checked;
  if (!subtitlesEnabled) pendingRender = undefined;
  applySubtitleVisibility();
});

for (const event of ['play', 'pause', 'seeking', 'seeked', 'ratechange', 'loadedmetadata', 'waiting', 'canplay', 'ended']) {
  video.addEventListener(event, () => {
    syncClock();
    renderDirty = true;
    if (video.paused) pendingRender = undefined;
    playButton.disabled = !Number.isFinite(video.duration);
    updatePlaybackControls();
  });
}
video.addEventListener('timeupdate', updatePlaybackControls);
video.addEventListener('loadedmetadata', () => {
  if (durationLooksBroken()) setStatus(brokenDurationMessage(), true);
});
video.addEventListener('error', () => {
  setStatus(`视频无法播放：${describeMediaError(video.error)}`, true);
});
window.addEventListener('resize', () => { renderDirty = true; });

async function processRenderQueue() {
  if (renderInFlight) return;
  renderInFlight = true;
  try {
    while (pendingRender) {
      const item = pendingRender;
      pendingRender = undefined;
      if (item.generation !== loadGeneration || item.target !== renderer || !rendererReady || !subtitlesEnabled) continue;
      try {
        await item.target.manualRender(item.data);
        stats.completedRenders += 1;
      } catch (error) {
        if (item.generation !== loadGeneration) continue;
        stats.renderErrors += 1;
        console.error(error);
      }
    }
  } finally {
    renderInFlight = false;
  }
}

function animationLoop(now) {
  stats.animationFrames += 1;
  correctClock(now);
  const shouldRender = rendererReady && subtitlesEnabled && video.videoWidth && video.videoHeight
    && (!video.paused || renderDirty);
  if (shouldRender) {
    const force = renderDirty && video.paused;
    if (fpsGate(now, force)) {
      if (pendingRender) stats.coalescedRenderRequests += 1;
      pendingRender = {
        target: renderer,
        generation: loadGeneration,
        data: {
          expectedDisplayTime: now,
          width: video.videoWidth,
          height: video.videoHeight,
          mediaTime: currentMediaTime(now),
        },
      };
      stats.renderRequests += 1;
      renderDirty = false;
      processRenderQueue();
    }
  }
  requestAnimationFrame(animationLoop);
}

requestAnimationFrame(animationLoop);

async function initializeDesktop() {
  if (!window.desktop?.loadDefaultFont) return;
  try {
    fontBytes = await window.desktop.loadDefaultFont();
    fontFileInput.closest('label').hidden = true;
    document.body.dataset.desktop = 'true';
    setStatus('桌面模式已自动加载黑体；请选择本地 MP4 和同名 ASS。');
  } catch (error) {
    console.warn(`自动加载黑体失败，请手动选择字体：${error.message}`);
  }
}

initializeDesktop();

window.__danmakuPlayer = {
  video,
  get canvas() { return canvas; },
  stats,
  get renderer() { return renderer; },
  get rendererReady() { return rendererReady; },
  get subtitlesEnabled() { return subtitlesEnabled; },
  get renderInFlight() { return renderInFlight; },
  get pendingRenderCount() { return pendingRender ? 1 : 0; },
  get fpsLimit() { return fpsLimit; },
  setFps: applyFpsSetting,
  seekBy,
  toggleFullscreen,
  currentMediaTime,
};
