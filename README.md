# 企鹅侠客 · 小池塘

俯视角移轴微缩风格的 WebGL2 小游戏，默认场景由代码生成，支持加载带贴图的 GLB 模型，无第三方库。

直接用浏览器打开 `index.html` 即可（也可 `python3 -m http.server` 后访问）。

- `src/core.js` 数学、噪声、WebGL 工具
- `src/world.js` 地形、池塘、树石竹、芦苇等程序化生成
- `src/shaders.js` 全部着色器（草、芦苇、水波、移轴后期）
- `src/glb.js` 解析 GLB、上传网格和贴图
- `src/game.js` 渲染管线、角色、交互与输入

WASD 默认跑动，按住 Shift 时步行。左键攻击，长按左键蓄力后松手跳劈。右键按住格挡，空格滑行。M 切换静音，滚轮调整远近。手机横屏游玩。初次打开时画质为中，移轴虚化为滑条的 10%。

## 加载 GLB 模型

从仓库根目录运行 `python3 -m http.server`，打开 [http://localhost:8000](http://localhost:8000)。在游戏页的控制台运行下面的示例。项目脚本也可以在异步函数中调用这个接口。

```js
const trunk = await PenguinGLB.add('assets/models/tree-trunk-low.glb', {
  x: -1,
  z: -5,
  scale: 8,
  rotationY: 0,
});
// trunk.remove(); // 从场景移除
```

`add(source, options)` 返回 Promise，等模型和贴图就绪后将模型加入场景。可以传入 URL、`File`、`Blob` 或 `ArrayBuffer`。`x`、`z` 是游戏世界坐标，默认在出生点。省略 `y` 时会贴合地面。`scale` 默认为 1，`rotationY` 使用弧度，`castShadow` 默认为 true，`tint` 可传 `[r, g, b]` 给整个模型乘一层底色。多个实例共享同一来源的网格和贴图，调用最后一个实例的 `remove()` 后释放。加载失败时 Promise 会拒绝，可以重新调用。

支持内嵌 PNG/JPEG 的 GLB 2.0 静态三角网格，包括节点层级、基础颜色、法线、金属度／粗糙度、双面和 Alpha 裁切。当前用于渲染静态道具，压缩扩展、骨骼动画、透明混合和碰撞暂未接入。
