# fixtures/gia · 容器节点模板 oracle

`container-node-oracle.gia` 是**第三方独立实现**（miliastra-beyond-simulator 的 studio/gia/codec.js，
用其作者自己的 GIA proto 与导出器）对同一场景导出的真实 GIA，用作我们 `export/gia.mjs` 的
「语义等价」对照样本；`container-node-oracle.decoded.json` 是用同一 proto 解码出的完整字段树。

- 场景：一个客户端控件模板（容器 800×600，中心锚点）+ 3 个图片子控件：
  矩形 100001（120×80, rot 30°, 0x80FF0000）、椭圆 100002（200×120, rot -15°, 0xFF3366CC）、
  三角形 100003（90×60, rot 45°, 0xFFFFFFFF），wire 顺序 = 底→顶 = [三角, 椭圆, 矩形]。
- GUID 1073741900..1073741903；Info.index 根=2、子=3/4/5（authoring 前序，wire 倒序）。
- 我们的导出器 GUID/索引会不同：对照时先把 GUID/索引归一，再比较「which/info 结构/data 顺序/details 字段/
  children 顺序/parent/四平台 layout/preset/颜色 ARGB/imageSlot/imageConfig」。
- 生成脚本与解码脚本在开发机 .scratch/oracle/（不入库）；GPL 仓代码没有复制进本仓库。
