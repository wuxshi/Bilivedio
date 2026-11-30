# 第三方组件与许可

本项目自身代码以 MIT 许可发布（见 [LICENSE](LICENSE)）。下列组件随程序一起分发或用于构建，遵循各自许可。

## 运行时依赖

### JASSUB

- 用途：在独立画布上实时渲染 ASS/SSA 字幕（弹幕）
- 版本：`^2.5.38`
- 许可：**LGPL-2.1-or-later**（其内部包含 libass 等组件，另有 ISC / MIT 等许可条款）
- 上游：<https://github.com/ThaUnknown/jassub>
- 许可文本：[licenses/JASSUB-LICENSE.txt](licenses/JASSUB-LICENSE.txt)

本项目以未修改的 npm 包形式使用 JASSUB，通过独立的 Web Worker / WASM 加载，
未将其源码并入本项目代码。如需替换该组件，可在 `node_modules/jassub` 处替换为
自行编译的版本后重新构建。

### Electron

- 用途：桌面运行时
- 版本：`^45.5.0`
- 许可：MIT
- 上游：<https://github.com/electron/electron>

## 构建与测试工具（不随程序分发）

| 组件 | 用途 | 许可 | 上游 |
| --- | --- | --- | --- |
| Vite | 前端构建 | MIT | <https://github.com/vitejs/vite> |
| electron-builder | 打包 | MIT | <https://github.com/electron-userland/electron-builder> |
| Playwright | 端到端测试 | Apache-2.0 | <https://github.com/microsoft/playwright> |
| sharp | 由 SVG 生成 ico | Apache-2.0 | <https://github.com/lovell/sharp> |

## 字体

程序不附带任何字体文件。桌面模式读取用户系统中的 `simhei.ttf`（黑体，微软随 Windows 提供），
不会将其复制或再分发。若系统缺少该字体，弹幕中文可能无法正常显示。
