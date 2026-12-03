# examples/mini · 星尘小品

一个约 300 行的完整小关卡，用来演示 GameForge 的全部日常 API：

- 720×960 世界 + 相机跟随 + 手机自适应缩放
- 键盘（WASD / 方向键）与虚拟摇杆（TouchStick）同时可用
- 精灵动画（hero_idle / hero_run / slime / gem / prop）与背景视差平铺
- 粒子爆发、飘字、震屏、音效、最高分存档、HUD 与结算界面

## 运行

    npm run serve        # 仓库根目录起零依赖服务
    # 打开 http://127.0.0.1:5174/examples/mini/

## 无头截图（Agent 的「眼睛」）

    npm run snapshot:mini                      # 抓 1.5s
    node examples/mini/snapshot.mjs --at 1,3   # 抓 1s 和 3s

截图输出到 `examples/tmp/`（已 gitignore）。直接用图片查看器或 `read_image` 打开。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.html` | 页面骨架、import map（`gameforge` → `../../engine/index.js`）、CSS 缩放 |
| `main.js` | 浏览器入口：加载资产 → 创建 Game → 注入摇杆 → RAF 主循环 |
| `scene.js` | 场景逻辑；只用相对路径 import，浏览器和 Node 共用 |
| `snapshot.mjs` | Node 无头渲染，复用同一份 `scene.js` |

想从这份示例开始做自己的游戏：复制整个目录，改 `scene.js` 的 `MiniScene`，
再把 `index.html` 的 import map 指向相对路径的引擎即可。
