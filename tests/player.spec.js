import { test, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// 需要一份真实的 MP4 + 同名 ASS 才能跑用例；用环境变量指定，未设置时自动跳过。
//   PLAYER_SAMPLE_DIR  ：视频所在目录
//   PLAYER_SAMPLE_NAME ：主文件名（不含扩展名，需存在 .mp4 与 .ass）
const sampleDirectory = process.env.PLAYER_SAMPLE_DIR || '';
const baseName = process.env.PLAYER_SAMPLE_NAME || '';
const videoPath = sampleDirectory && baseName ? path.join(sampleDirectory, `${baseName}.mp4`) : '';
const assPath = sampleDirectory && baseName ? path.join(sampleDirectory, `${baseName}.ass`) : '';
const fontPath = process.env.PLAYER_FONT_PATH || String.raw`C:\Windows\Fonts\simhei.ttf`;
const evidenceDirectory = path.resolve(process.cwd(), 'test-artifacts');

test.beforeEach(() => {
  test.skip(!videoPath, '未设置 PLAYER_SAMPLE_DIR / PLAYER_SAMPLE_NAME，跳过需要样例视频的用例');
});

async function seek(page, seconds) {
  await page.locator('#seek-time').fill(String(seconds));
  await page.locator('#seek-form button').click();
  await expect.poll(() => page.locator('#video').evaluate((video) => video.currentTime)).toBeCloseTo(seconds, 2);
}

test('M3：原30fps视频的播放、同步、seek与弹幕开关', async ({ page }) => {
  const consoleErrors = [];
  const failedResponses = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const location = message.location();
      consoleErrors.push(`${message.text()} @ ${location.url}:${location.lineNumber}`);
    }
  });

  await page.goto('/');
  await page.locator('#video-file').setInputFiles(videoPath);
  await expect.poll(() => page.locator('#video').evaluate((video) => video.duration)).toBeGreaterThan(21000);
  await page.locator('#font-file').setInputFiles(fontPath);
  await page.locator('#ass-file').setInputFiles(assPath);
  await expect(page.locator('#status')).toContainText('JASSUB 已加载');
  await expect(page.locator('#subtitles-toggle')).toBeEnabled();
  await expect(page.locator('canvas')).toHaveCount(1);

  const videoFileName = await page.locator('#video-file').evaluate((input) => input.files[0].name);
  expect(videoFileName).toBe(`${baseName}.mp4`);
  expect(videoFileName).not.toContain('_60fps');

  await seek(page, 5.521);
  await page.locator('#play-button').click();
  await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(false);
  await page.waitForTimeout(1200);
  const playingTime = await page.locator('#video').evaluate((video) => video.currentTime);
  expect(playingTime).toBeGreaterThan(5.7);

  const driftSamples = [];
  for (let index = 0; index < 4; index += 1) {
    driftSamples.push(await page.evaluate(() => {
      const player = window.__danmakuPlayer;
      return Math.abs(player.video.currentTime - player.currentMediaTime(performance.now()));
    }));
    await page.waitForTimeout(100);
  }
  expect(Math.max(...driftSamples)).toBeLessThan(0.15);

  await page.locator('#play-button').click();
  await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(true);
  const pausedTime = await page.locator('#video').evaluate((video) => video.currentTime);
  await page.waitForTimeout(500);
  expect(await page.locator('#video').evaluate((video) => video.currentTime)).toBe(pausedTime);

  await seek(page, 10.5);
  await seek(page, 5.521);
  await page.locator('#play-button').click();
  await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(false);
  await page.waitForTimeout(300);

  await page.locator('#subtitles-toggle').uncheck();
  await expect(page.locator('canvas')).toHaveCSS('visibility', 'hidden');
  const hiddenStart = await page.locator('#video').evaluate((video) => video.currentTime);
  await page.waitForTimeout(600);
  const hiddenEnd = await page.locator('#video').evaluate((video) => video.currentTime);
  expect(hiddenEnd).toBeGreaterThan(hiddenStart);
  expect(await page.locator('#video').evaluate((video) => video.paused)).toBe(false);

  await page.locator('#subtitles-toggle').check();
  await expect(page.locator('canvas')).toHaveCSS('visibility', 'visible');
  const queueMetrics = await page.evaluate(async () => {
    const player = window.__danmakuPlayer;
    let maxPending = 0;
    let maxInFlight = 0;
    const start = performance.now();
    return new Promise((resolve) => {
      function sample(now) {
        maxPending = Math.max(maxPending, player.pendingRenderCount);
        maxInFlight = Math.max(maxInFlight, player.renderInFlight ? 1 : 0);
        if (now - start < 1000) requestAnimationFrame(sample);
        else resolve({ maxPending, maxInFlight, stats: { ...player.stats } });
      }
      requestAnimationFrame(sample);
    });
  });
  expect(queueMetrics.maxPending).toBeLessThanOrEqual(1);
  expect(queueMetrics.maxInFlight).toBeLessThanOrEqual(1);
  expect(queueMetrics.stats.renderErrors).toBe(0);
  expect(failedResponses).toEqual([]);
  expect(consoleErrors).toEqual([]);

  await mkdir(evidenceDirectory, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDirectory, 'm3-subtitles-enabled.png'), fullPage: true });
  const report = {
    step: 'M3',
    result: 'PASS',
    videoFileName,
    videoDuration: await page.locator('#video').evaluate((video) => video.duration),
    playingTime,
    maxClockDriftMs: Math.max(...driftSamples) * 1000,
    pausedTime,
    hiddenStart,
    hiddenEnd,
    queueMetrics,
    consoleErrors,
    screenshot: 'm3-subtitles-enabled.png',
  };
  await writeFile(path.join(evidenceDirectory, 'm3-validation.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  await page.locator('#play-button').click();
});

test('M4：30fps视频上的JASSUB按60Hz呈现帧渲染', async ({ page }) => {
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`${message.text()} @ ${message.location().url}`);
  });

  await page.goto('/');
  await page.locator('#video-file').setInputFiles(videoPath);
  await expect.poll(() => page.locator('#video').evaluate((video) => video.duration)).toBeGreaterThan(21000);
  await page.locator('#font-file').setInputFiles(fontPath);
  await page.locator('#ass-file').setInputFiles(assPath);
  await expect(page.locator('#status')).toContainText('JASSUB 已加载');
  await seek(page, 5.521);

  await page.evaluate(() => {
    const player = window.__danmakuPlayer;
    const metrics = { requests: [], completions: [], videoFrames: [], longTasks: [] };
    window.__m4Metrics = metrics;
    const originalManualRender = player.renderer.manualRender.bind(player.renderer);
    player.renderer.manualRender = (data) => {
      const request = {
        requestedAt: performance.now(),
        expectedDisplayTime: data.expectedDisplayTime,
        mediaTime: data.mediaTime,
        pending: player.pendingRenderCount,
      };
      metrics.requests.push(request);
      return originalManualRender(data).then((result) => {
        metrics.completions.push({ completedAt: performance.now(), mediaTime: data.mediaTime });
        return result;
      });
    };
    function onVideoFrame(now, metadata) {
      metrics.videoFrames.push({ now, mediaTime: metadata.mediaTime, presentedFrames: metadata.presentedFrames });
      if (!player.video.paused) player.video.requestVideoFrameCallback(onVideoFrame);
    }
    player.video.requestVideoFrameCallback(onVideoFrame);
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) metrics.longTasks.push({ startTime: entry.startTime, duration: entry.duration });
      });
      observer.observe({ type: 'longtask', buffered: false });
    }
  });

  await page.locator('#play-button').click();
  await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(false);
  const start = await page.evaluate(() => {
    const metrics = window.__m4Metrics;
    metrics.requests.length = 0;
    metrics.completions.length = 0;
    metrics.videoFrames.length = 0;
    metrics.longTasks.length = 0;
    return { at: performance.now(), stats: { ...window.__danmakuPlayer.stats } };
  });
  await page.waitForTimeout(5000);
  const end = await page.evaluate(() => ({
    at: performance.now(),
    stats: { ...window.__danmakuPlayer.stats },
    metrics: window.__m4Metrics,
  }));
  await page.locator('#play-button').click();

  const durationSeconds = (end.at - start.at) / 1000;
  const intervals = end.metrics.requests.slice(1).map((item, index) => item.requestedAt - end.metrics.requests[index].requestedAt);
  const videoIntervals = end.metrics.videoFrames.slice(1).map((item, index) => item.now - end.metrics.videoFrames[index].now);
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  };
  const report = {
    step: 'M4',
    result: 'PASS',
    videoFileName: await page.locator('#video-file').evaluate((input) => input.files[0].name),
    durationSeconds,
    rafHz: (end.stats.animationFrames - start.stats.animationFrames) / durationSeconds,
    requestHz: end.metrics.requests.length / durationSeconds,
    completedHz: end.metrics.completions.length / durationSeconds,
    videoCallbackHz: end.metrics.videoFrames.length / durationSeconds,
    medianRequestIntervalMs: median(intervals),
    medianVideoFrameIntervalMs: median(videoIntervals),
    uniqueMediaTimeRatio: new Set(end.metrics.requests.map((item) => item.mediaTime)).size / end.metrics.requests.length,
    maxPending: Math.max(...end.metrics.requests.map((item) => item.pending)),
    longTasks: end.metrics.longTasks,
    renderErrors: end.stats.renderErrors - start.stats.renderErrors,
    consoleErrors,
    potPlayerBaseline: '此前用户实测：60fps纯视频＋同名ASS比30fps源更顺滑，且字幕可开关',
  };

  expect(report.videoFileName).toBe(`${baseName}.mp4`);
  expect(report.rafHz).toBeGreaterThan(50);
  expect(report.rafHz).toBeLessThan(70);
  expect(report.requestHz).toBeGreaterThan(50);
  expect(report.requestHz).toBeLessThan(70);
  expect(report.completedHz).toBeGreaterThan(50);
  expect(report.videoCallbackHz).toBeGreaterThan(25);
  expect(report.videoCallbackHz).toBeLessThan(35);
  expect(report.medianRequestIntervalMs).toBeGreaterThan(8);
  expect(report.medianRequestIntervalMs).toBeLessThan(25);
  expect(report.medianVideoFrameIntervalMs).toBeGreaterThan(25);
  expect(report.uniqueMediaTimeRatio).toBeGreaterThan(0.98);
  expect(report.maxPending).toBeLessThanOrEqual(1);
  expect(report.renderErrors).toBe(0);
  expect(consoleErrors).toEqual([]);

  await mkdir(evidenceDirectory, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDirectory, 'm4-after-5s.png'), fullPage: true });
  await writeFile(path.join(evidenceDirectory, 'm4-validation.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
});
