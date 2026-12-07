# 企鹅侠客 · 小池塘

俯视角移轴微缩风格的 WebGL2 小游戏，所有画面由代码生成，无贴图、无第三方库。

直接用浏览器打开 `index.html` 即可（也可 `python3 -m http.server` 后访问）。

- `src/core.js` 数学、噪声、WebGL 工具
- `src/world.js` 地形、池塘、树石竹、芦苇等程序化生成
- `src/shaders.js` 全部着色器（草、芦苇、水波、移轴后期）
- `src/game.js` 渲染管线、角色、交互与输入

操作：WASD 走、Shift 跑、空格挥剑（连按三连招）、K 肚皮滑行、Q/E 转视角、R 下雨、点水面起涟漪。手机竖着拿时画面自动转成横屏。
