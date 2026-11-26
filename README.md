# better-jandan · 煎蛋女装热榜

[![version](https://img.shields.io/badge/version-0.2.0-orange)](jandan-beauty-hot.user.js)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

煎蛋网（jandan.net）女装频道的 OO 热榜油猴脚本。官方热榜只有无聊图/树洞/随手拍，没有女装频道——这个脚本把女装投稿按点赞重新排名，给你**日榜 / 周榜 / 月榜**三个榜单。

## 功能

- 🔥 **三个榜单**：日榜（今天 0 点至今）/ 周榜（近 7 天）/ 月榜（近 30 天）
- 📊 **两种排名口径**：
  - **新增 OO**：时段内新增的点赞数（时段内发布的帖子全部 OO 计为新增；更早的帖子用本地每日快照计算差值，无快照的老帖标「无基线」沉底）
  - **累计 OO**：帖子当前总 OO 数
- 🖼 **两种视图**：
  - **网格**：小图卡片墙，按钮翻页
  - **流式**：单列大图往下刷，多图帖展示全部图，**滚动到底自动懒加载**
- 💾 **本地快照**：每次扫描自动记录每帖当天 OO 数（localStorage），用得越久「新增 OO」越准
- ⚡ **增量扫描**：每天只扫新帖秒开；首次切周榜/月榜自动补扫历史（有进度条）
- 🔒 **纯本地运行**：数据只存浏览器 localStorage，不上传任何服务器

## 截图

| 网格视图 | 流式视图 |
|---|---|
| ![网格视图](docs/images/grid.png) | ![流式视图](docs/images/feed.png) |

## 安装

1. 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展（Chrome / Edge / Firefox 均可）
2. 三选一：
   - **Greasyfork 安装**（推荐，自动更新）：（发布后补充链接）
   - **GitHub 直链安装**：点击 [jandan-beauty-hot.user.js](https://raw.githubusercontent.com/zhangqxgz/better-jandan/main/jandan-beauty-hot.user.js)，Tampermonkey 会弹出安装页
   - **手动安装**：Tampermonkey → 添加新脚本 → 粘贴 [`jandan-beauty-hot.user.js`](jandan-beauty-hot.user.js) 全文 → Ctrl+S
3. 打开 https://jandan.net/beauty ，右下角出现红色「📊 热榜」按钮即成功

## 使用

| 操作 | 说明 |
|---|---|
| 点「📊 热榜」 | 打开榜单弹层，默认日榜 |
| 日榜 / 周榜 / 月榜 | 切换时段；日榜默认按「新增 OO」，周/月榜默认按「累计 OO」 |
| 新增 OO / 累计 OO | 手动切换排名口径（卡片上绿色 `+N` 为时段新增） |
| 网格 / 流式 | 切换视图，脚本记住偏好 |
| 🔄 | 强制重新扫描（忽略缓存；登录煎蛋后点它可解锁更早数据） |
| Esc / 点遮罩 | 关闭弹层 |

**建议每天开一次热榜**：快照积累几天后，周榜/月榜的「新增 OO」排名就是精确值了。

## 常见问题

- **月榜数据不全 / 提示已到可访问下限**：煎蛋官方限制未登录用户只能回溯约 14 天。登录煎蛋账号后点 🔄 即可扫满 30 天
- **卡片上的「无基线」是什么**：该帖发布早于你的首次扫描，没有时段起点的 OO 快照，无法计算精确新增。多用几天快照齐了就没有了
- **想清空重新统计**：F12 → Console 执行
  `['jdhot_items_v2','jdhot_hist_v1','jdhot_meta_v2'].forEach(k=>localStorage.removeItem(k))` 后刷新
- **换浏览器 / 换电脑**：快照存在本地 localStorage，不随账号同步，需重新积累

## 原理

- 数据源：煎蛋官方接口 `GET /api/comment/post/108629?order=desc&page=N`（108629 = 女装频道），直接返回每帖 `vote_positive/vote_negative/发布时间/图片`，脚本在页面上下文同源调用，自动携带登录 cookie
- 页码从最新页（最大页码）往前扫，命中缓存区即停；每日快照存 `jdhot_hist_v1`，帖子缓存存 `jdhot_items_v2`，元信息存 `jdhot_meta_v2`

## 开发

```bash
# 语法检查
node --check jandan-beauty-hot.user.js

# 浏览器端 e2e（Windows + Edge + puppeteer-core）
cd test/e2e
npm install
# 先启动: msedge --remote-debugging-port=9223 --user-data-dir=C:\Windows\Temp\edge-jd-test https://jandan.net/beauty
node cdp-test.mjs    # 全流程回归
node shots-v2.mjs    # 截图
```

## License

[MIT](LICENSE)。脚本仅供学习交流，图片内容版权归煎蛋网及原作者所有。
