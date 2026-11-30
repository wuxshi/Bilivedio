import { test, expect } from '@playwright/test';
import { _electron as electron } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// 需要一份真实的 MP4 + 同名 ASS 才能跑用例；用环境变量指定，未设置时自动跳过。
//   PLAYER_SAMPLE_DIR  ：视频所在目录
//   PLAYER_SAMPLE_NAME ：主文件名（不含扩展名，需存在 .mp4 与 .ass）
const sampleDirectory = process.env.PLAYER_SAMPLE_DIR || '';
const baseName = process.env.PLAYER_SAMPLE_NAME || '';
const videoPath = sampleDirectory && baseName ? path.join(sampleDirectory, `${baseName}.mp4`) : '';
const assPath = sampleDirectory && baseName ? path.join(sampleDirectory, `${baseName}.ass`) : '';
const evidenceDirectory = path.resolve(process.cwd(), 'test-artifacts');

test.beforeEach(() => {
  test.skip(!videoPath, '未设置 PLAYER_SAMPLE_DIR / PLAYER_SAMPLE_NAME，跳过需要样例视频的用例');
});

async function loadSample(page) {
  await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');
  await expect(page.locator('#font-file')).toBeHidden();
  await page.locator('#video-file').setInputFiles(videoPath);
  await expect.poll(() => page.locator('#video').evaluate((video) => video.duration)).toBeGreaterThan(21000);
  await page.locator('#ass-file').setInputFiles(assPath);
  await expect(page.locator('#status')).toContainText('JASSUB 已加载');
  await expect(page.locator('#subtitles-toggle')).toBeEnabled();
}

test('M15：同名ASS自动加载、跳转占位与弹幕帧率可选', async () => {
  const electronApp = await electron.launch({ args: ['.'] });
  try {
    const page = await electronApp.firstWindow();
    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');

    const seekInput = page.locator('#seek-time');
    expect(await seekInput.inputValue()).toBe('');
    expect(await seekInput.getAttribute('placeholder')).toBe('输入跳转时间（秒）');
    expect(await page.locator('#fps-select').inputValue()).toBe('60');

    await page.locator('#video-file').setInputFiles(videoPath);
    await expect(page.locator('#status')).toContainText('已自动加载同目录同名弹幕');
    await expect.poll(() => page.evaluate(() => document.body.dataset.autoSubtitle)).toBe('true');
    await expect(page.locator('#subtitles-toggle')).toBeEnabled();

    await seekInput.fill('');
    await page.locator('#seek-form button').click();
    await expect(page.locator('#status')).toContainText('请输入跳转时间（秒）');

    await page.locator('#play-button').click();
    await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(false);
    await page.locator('#fps-select').selectOption('30');
    const slowStart = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    await page.waitForTimeout(3000);
    const slowEnd = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    const slowHz = (slowEnd.stats.renderRequests - slowStart.stats.renderRequests) / ((slowEnd.at - slowStart.at) / 1000);
    expect(slowHz).toBeGreaterThan(22);
    expect(slowHz).toBeLessThan(38);

    await page.locator('#fps-select').selectOption('auto');
    const fastStart = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    await page.waitForTimeout(2000);
    const fastEnd = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    const fastHz = (fastEnd.stats.renderRequests - fastStart.stats.renderRequests) / ((fastEnd.at - fastStart.at) / 1000);
    expect(fastHz).toBeGreaterThan(45);

    await page.locator('#fps-select').selectOption('30');
    await page.reload();
    await expect(page.locator('#fps-select')).toHaveValue('30');
    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');

    // 还原默认 60，避免测试污染真实使用的本地存储
    await page.locator('#fps-select').selectOption('60');
    await expect(page.locator('#fps-select')).toHaveValue('60');

    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(
      path.join(evidenceDirectory, 'm15-validation.json'),
      JSON.stringify({ step: 'M15', result: 'PASS', autoSubtitle: true, seekPlaceholder: true, slowHz, fastHz, persistedFps: 30 }, null, 2) + '\n',
      'utf8',
    );
  } finally {
    await electronApp?.close();
  }
});

test('M10/M11：左右键10秒跳转与含控件全屏', async () => {
  const electronApp = await electron.launch({ args: ['.'] });
  try {
    const page = await electronApp.firstWindow();
    const currentTime = () => page.locator('#video').evaluate((video) => video.currentTime);
    const seekTo = async (seconds) => {
      await page.locator('#seek-time').fill(String(seconds));
      await page.locator('#seek-form button').click();
      await expect.poll(async () => Math.abs((await currentTime()) - seconds), { timeout: 15000 }).toBeLessThan(0.6);
    };
    const pressArrow = async (key) => {
      await page.locator('body').click({ position: { x: 4, y: 4 } });
      await page.keyboard.press(key);
    };

    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');
    await page.locator('#video-file').setInputFiles(videoPath);
    await expect(page.locator('#status')).toContainText('已自动加载同目录同名弹幕');
    await expect.poll(() => page.locator('#video').evaluate((video) => video.duration)).toBeGreaterThan(21000);
    await seekTo(100);
    await pressArrow('ArrowRight');
    await expect.poll(async () => Math.abs((await currentTime()) - 110), { timeout: 15000 }).toBeLessThan(0.6);
    await pressArrow('ArrowLeft');
    await expect.poll(async () => Math.abs((await currentTime()) - 100), { timeout: 15000 }).toBeLessThan(0.6);

    await seekTo(3);
    await pressArrow('ArrowLeft');
    await expect.poll(async () => await currentTime(), { timeout: 15000 }).toBeLessThan(0.6);

    await page.locator('#fullscreen-button').click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('player-shell');
    await expect(page.locator('#fullscreen-button')).toHaveText('退出全屏');
    expect(await page.evaluate(() => document.fullscreenElement?.querySelector('.playback-controls') !== null)).toBe(true);

    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await expect(page.locator('#fullscreen-button')).toHaveText('全屏');

    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(
      path.join(evidenceDirectory, 'm10-m11-validation.json'),
      JSON.stringify({ step: 'M10/M11', result: 'PASS', arrowStepSeconds: 10, clampedAtZero: true, fullscreenContainsControls: true }, null, 2) + '\n',
      'utf8',
    );
  } finally {
    await electronApp?.close();
  }
});

test('M22：空格键播放/暂停', async () => {
  const electronApp = await electron.launch({ args: ['.'] });
  try {
    const page = await electronApp.firstWindow();
    const paused = () => page.locator('#video').evaluate((video) => video.paused);

    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');
    await page.locator('#video-file').setInputFiles(videoPath);
    await expect.poll(() => page.locator('#video').evaluate((video) => video.duration)).toBeGreaterThan(21000);

    await page.locator('body').click({ position: { x: 4, y: 4 } });
    expect(await paused()).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(paused).toBe(false);
    await expect(page.locator('#play-button')).toHaveText('暂停');

    await page.keyboard.press('Space');
    await expect.poll(paused).toBe(true);
    await expect(page.locator('#play-button')).toHaveText('播放');

    // 焦点在播放按钮上时按空格只应切换一次，不能被按钮默认激活再切回
    await page.locator('#play-button').click();
    await expect.poll(paused).toBe(false);
    await page.keyboard.press('Space');
    await expect.poll(paused).toBe(true);
    await page.waitForTimeout(400);
    expect(await paused()).toBe(true);

    // 输入框内空格不触发切换播放状态（number 输入框本身也不接受空格）
    await page.locator('#seek-time').click();
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    expect(await paused()).toBe(true);
    expect(await page.locator('#seek-time').inputValue()).toBe('');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('seek-time');

    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(
      path.join(evidenceDirectory, 'm22-validation.json'),
      JSON.stringify({ step: 'M22', result: 'PASS', spaceToggles: true, spaceIgnoredInInput: true }, null, 2) + '\n',
      'utf8',
    );
  } finally {
    await electronApp?.close();
  }
});

test('M5：Electron桌面播放、60Hz、开关与重启', async () => {
  let electronApp;
  const consoleErrors = [];
  const observeErrors = (page) => {
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`${message.text()} @ ${message.location().url}`);
    });
  };

  try {
    electronApp = await electron.launch({ args: ['.'] });
    let page = await electronApp.firstWindow();
    observeErrors(page);
    await loadSample(page);
    await page.locator('#seek-time').fill('5.521');
    await page.locator('#seek-form button').click();
    await expect.poll(() => page.locator('#video').evaluate((video) => video.currentTime)).toBeCloseTo(5.521, 2);
    await page.locator('#play-button').click();
    await expect.poll(() => page.locator('#video').evaluate((video) => video.paused)).toBe(false);

    const start = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    await page.waitForTimeout(3000);
    const end = await page.evaluate(() => ({ at: performance.now(), stats: { ...window.__danmakuPlayer.stats } }));
    const renderHz = (end.stats.renderRequests - start.stats.renderRequests) / ((end.at - start.at) / 1000);
    expect(renderHz).toBeGreaterThan(50);
    expect(renderHz).toBeLessThan(70);

    await page.locator('#subtitles-toggle').uncheck();
    await expect(page.locator('canvas')).toHaveCSS('visibility', 'hidden');
    const hiddenStart = await page.locator('#video').evaluate((video) => video.currentTime);
    await page.waitForTimeout(500);
    const hiddenEnd = await page.locator('#video').evaluate((video) => video.currentTime);
    expect(hiddenEnd).toBeGreaterThan(hiddenStart);
    await page.locator('#subtitles-toggle').check();
    await expect(page.locator('canvas')).toHaveCSS('visibility', 'visible');
    expect(end.stats.renderErrors - start.stats.renderErrors).toBe(0);

    await mkdir(evidenceDirectory, { recursive: true });
    await page.screenshot({ path: path.join(evidenceDirectory, 'm5-electron.png'), fullPage: true });
    await page.locator('#play-button').click();
    await electronApp.close();

    electronApp = await electron.launch({ args: ['.'] });
    page = await electronApp.firstWindow();
    observeErrors(page);
    await loadSample(page);
    const restartedDuration = await page.locator('#video').evaluate((video) => video.duration);
    expect(restartedDuration).toBeGreaterThan(21000);
    expect(consoleErrors).toEqual([]);

    const report = {
      step: 'M5',
      result: 'PASS',
      videoFileName: `${baseName}.mp4`,
      automaticSimHei: true,
      renderHz,
      hiddenStart,
      hiddenEnd,
      restarted: true,
      restartedDuration,
      consoleErrors,
      screenshot: 'm5-electron.png',
    };
    await writeFile(path.join(evidenceDirectory, 'm5-validation.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  } finally {
    await electronApp?.close();
  }
});

test('M23：连续更换视频 8 次后弹幕仍能正常渲染', async () => {
  test.setTimeout(300000);
  const electronApp = await electron.launch({ args: ['.'] });
  try {
    const page = await electronApp.firstWindow();
    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');
    for (let index = 1; index <= 8; index += 1) {
      await page.locator('#video-file').setInputFiles(videoPath);
      await expect(page.locator('#status')).toContainText('已自动加载同目录同名弹幕');
      await expect.poll(() => page.evaluate(() => document.body.dataset.subtitlesReady), { timeout: 30000 }).toBe('true');
      await expect(page.locator('#subtitles-toggle')).toBeEnabled();
    }
    const before = await page.evaluate(() => window.__danmakuPlayer.stats.completedRenders);
    await page.locator('#video').evaluate((video) => { video.muted = true; return video.play(); });
    await page.waitForTimeout(4000);
    const after = await page.evaluate(() => window.__danmakuPlayer.stats.completedRenders);
    expect(after).toBeGreaterThan(before);
  } finally {
    await electronApp?.close();
  }
});
test('M24：快速连续切换视频后弹幕仍能恢复渲染', async () => {
  test.setTimeout(300000);
  const electronApp = await electron.launch({ args: ['.'] });
  try {
    const page = await electronApp.firstWindow();
    await expect.poll(() => page.evaluate(() => document.body.dataset.desktop)).toBe('true');
    for (let index = 1; index <= 6; index += 1) {
      await page.locator('#video-file').setInputFiles(videoPath);
      await page.waitForTimeout(150);
    }
    await expect(page.locator('#status')).toContainText('已自动加载同目录同名弹幕', { timeout: 60000 });
    await expect.poll(() => page.evaluate(() => document.body.dataset.subtitlesReady), { timeout: 60000 }).toBe('true');
    const before = await page.evaluate(() => window.__danmakuPlayer.stats.completedRenders);
    await page.locator('#video').evaluate((video) => { video.muted = true; return video.play(); });
    await page.waitForTimeout(4000);
    const after = await page.evaluate(() => window.__danmakuPlayer.stats.completedRenders);
    expect(after).toBeGreaterThan(before);
  } finally {
    await electronApp?.close();
  }
});