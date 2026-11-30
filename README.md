# 弹幕播放器（danmaku-player）

一个本地 **MP4 + ASS 弹幕** 桌面播放器。视频和弹幕是两个独立的层：弹幕可以随时开关，不影响画面，也不会重新编码或修改视频文件。

基于 Electron，使用 [JASSUB](https://github.com/ThaUnknown/jassub) 在独立画布上实时渲染 ASS 弹幕。全部操作在本机完成，不联网、不上传、不转码。

## 功能

- **视频与弹幕分离**：画面始终是原始 MP4；关闭弹幕只是隐藏叠加层，不改变画质与文件。
- **自动加载同名弹幕**：选完视频后自动查找同目录、同主文件名的 `.ass`（其次 `.ssa`），成功与失败都有明确提示。
- **手动加载弹幕**：也可自行选择任意 `.ass` / `.ssa` 文件。
- **弹幕开关**：一键显示/隐藏，视频继续播放。
- **弹幕帧率可选**：跟随刷新率 / 30 / 60 / 120，默认 60，选择会被记住。
- **键盘操作**：空格播放/暂停，← / → 前进/后退 10 秒，F 全屏，Esc 退出全屏。
- **进度控制**：拖动进度条，或输入秒数精确跳转。
- **含控件的全屏**：画面、弹幕与播放控件一起全屏，比例一致不错位。
- **损坏时长自动修复**：部分 MP4 的编辑列表（elst）被写成 0 导致“只有零点几秒”，程序在内存中修正后播放，源文件不变。
- **字体兜底**：把字幕里的字体名统一映射到系统“黑体”，减少中文显示成方块的问题。
- **纯本地**：不联网、不上传、不打包任何视频或弹幕。

详细操作（面向普通用户）见 [docs/使用说明.md](docs/使用说明.md)。

## 运行环境

- Windows 10 1809 及以上 / 64 位
- Node.js 20+（仅开发与构建需要；打包后的 exe 不需要）

## 开发与运行

```bash
npm install

npm run electron   # 以桌面程序启动（可自动加载同名 ASS、自动使用系统黑体）
npm run dev        # 浏览器调试（localhost；不支持自动加载同名弹幕，需手动选字体）
npm run build      # 构建前端产物到 dist/
```

## 打包 Windows 便携版

```bash
npm run dist:win
```

产物：`release/DanmakuPlayer-<版本>-portable-x64.exe`（单文件免安装，首次启动需要自解压，稍慢）。

图标由 `logo.svg` 生成（`npm run icon`），输出 `build/icon.ico`。

## 测试

测试需要一个真实的 MP4 及同名 ASS 作为样例，用环境变量指定；未设置时相关用例自动跳过。

```powershell
$env:PLAYER_SAMPLE_DIR  = "D:\videos"
$env:PLAYER_SAMPLE_NAME = "EP01"     # 目录下需存在 EP01.mp4 与 EP01.ass
npm test
```

可选：`PLAYER_FONT_PATH` 指定字体文件，`CHROME_PATH` 指定浏览器内核路径。

## 目录结构

```
electron/            主进程、预加载脚本（窗口、本地静态服务、同目录字幕读取、字体读取）
src/main.js          播放器主逻辑（播放控制、弹幕加载、键盘快捷键、全屏）
src/mp4-edit-list.js MP4 编辑列表（elst）内存修复
src/style.css        界面样式
tests/               Playwright 端到端测试
scripts/make-icon.mjs 由 logo.svg 生成多尺寸 ico
docs/使用说明.md      面向普通用户的操作手册
```

## 第三方组件与许可

本项目代码以 [MIT](LICENSE) 许可发布。运行时依赖以下开源组件，其许可与链接见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)：

- JASSUB（弹幕渲染，LGPL-2.1-or-later，内含 libass / ISC）
- Electron（MIT）
- Vite（MIT）
- Playwright（Apache-2.0，仅开发测试使用）
- sharp（Apache-2.0，仅构建图标使用）
