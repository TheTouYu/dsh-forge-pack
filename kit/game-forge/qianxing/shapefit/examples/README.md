# shapefit examples · 可直接导入的示例产物

## icon-256（推荐先测这个）

- 输入：仓库外的 .scratch/shapefit-in/icon-256.png（256×256 合成图标；如需重建：见文末命令）
- 拟合：count=40（modes 3,5 = 椭圆 + 旋转矩形），PSNR 23.91 dB，41 个控件（含 1 个整幅背景）
- 文件：
  - icon-256.container-node.gia ← **导入编辑器为客户端控件模板**
  - icon-256.preview.png / icon-256.compare.png（原图 | 拟合 | 差异）
  - icon-256.primitives.json / icon-256.lua / report.json

## poster-512

- 输入：仓库外的海报合成图 512×512；count=300，PSNR 28.75 dB，301 个控件
- 文件：poster-512.primitives.json / preview.png / lua（.gia / compare / report 太大未入库）
- 从 primitives JSON 重新导出 GIA（确定性，filePath 时间戳除外）：
  `node qianxing/shapefit/cli.mjs gia --primitives qianxing/shapefit/examples/poster-512/poster-512.primitives.json --out out/shapefit/poster-512`

## 重建 icon-256 示例（本轮生成命令）

```bash
node qianxing/shapefit/cli.mjs fit --input <图标.png> --out out/shapefit/icon-256 \
  --name icon-256 --count 40 --modes 3,5 --size 256 --work-size 256
```

## 导入验证（用户配合，详见 docs/SHAPEFIT.md §8）

1. 先把 `icon-256.container-node.gia` 放进游戏 export 目录（编辑器只在该目录看到可导入文件）：
   `C:\Users\Administrator\AppData\LocalLow\miHoYo\原神\BeyondLocal\Beyond_Local_Export\`
   （本机已放好）；再在编辑器里用「导入资产 / 导入 GIA」入口导入（测试图操作，别用正式存档）。
2. 保存地图 → 告诉 Agent（或在编辑器里把模板使用一次再保存，验证可实例化）。
3. Agent 用导入前后 .gil 快照做记录级差分，按 §8.4 的 8 条判据 PASS/FAIL。
