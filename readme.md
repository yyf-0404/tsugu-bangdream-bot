


<h1 align="center">Tsugu BangDream Bot</h1>

<div align="center">

*✨ BanG Dream！少女乐团派对 多功能 BOT ✨*


[![](https://img.shields.io/npm/dt/koishi-plugin-tsugu-bangdream-bot?style=flat-square)](https://www.npmjs.com/package/koishi-plugin-tsugu-bangdream-bot)
[![](https://img.shields.io/npm/v/koishi-plugin-tsugu-bangdream-bot?logo=npm&style=flat-square)](https://www.npmjs.org/package/node-telegram-bot-api)
[![](https://img.shields.io/badge/📦%20data-bestdori-blue)](https://bestdori.com/) 
[![](https://img.shields.io/badge/📦%20data-bandoristation-yellowgreen)](https://bandoristation.com/) 
[![](https://img.shields.io/badge/💬%20chat-QQ%20Group-blue)](https://qm.qq.com/q/pMXaWVefzG)
[![](https://img.shields.io/badge/🤖%20bot-QQ%20Bot-pink)](https://qun.qq.com/qunpro/robot/qunshare?robot_uin=3889000770&robot_appid=102076262&biz_type=0)
</div>

---

<h2 align="center"> 🧩 前端插件 </h2>


### **[Koishi](https://koishi.chat/zh-CN/)**
> Koishi 是一个跨平台、可扩展、高性能的聊天机器人框架

本仓库根目录部分为 Koishi 前端插件, 插件基于 Koishi 内置指令系统开发, 原生支持跨平台使用.  
插件可以在 Koishi [插件市场](https://koishi.chat/zh-CN/market/)中安装.  

#### 活动歌榜

`ycxmusic` 和 `歌榜` 都需要档位。和 `ycx` 一样，省略活动 ID 会查询当前活动，省略服务器会使用用户的主服。

| 输入 | 查询内容 |
| --- | --- |
| `ycxmusic 1000` | 本期全部歌曲的 T1000 |
| `歌榜 10 jp` | 日服本期每首歌的前十 |
| `ycxmusic 1000 329 cn` | 国服 329 期全部歌曲的 T1000 |
| `ycxmusic 1000 448 329 cn` | 只查国服 329 期的歌曲 448 |
| `ycxmusic 1000 801` | 只查本期的歌曲 801 |

兼容原来的单曲输入。档位后只有一个数字时，若该数字是本期歌曲 ID，则优先查询该曲，否则按活动 ID 查询。编号重合时，可用 `ycxmusic 1000 全部 329 cn` 明确查询整期。挑战活动按活动曲序逐首出图，组曲活动只返回一张合计榜。

自建服务需同时更新 Koishi 插件和后端，旧版后端仍会要求传入歌曲。

---

> 得益于前后端分离的设计, 除了官方的 Koishi 插件外, 社区还提供了其余主流平台的插件支持


### **[NoneBot](https://nonebot.dev/)** 
> NoneBot2 是一个现代、跨平台、可扩展的 Python 聊天机器人框架

[nonebot-plugin-tsugu-bangdream-bot](https://github.com/WindowsSov8forUs/nonebot-plugin-tsugu-bangdream-bot) 是由 WindowsSov8 维护的 NoneBot2 前端插件, 旨在于 NoneBot 上还原 koishi-plugin-tsugu-bangdream-bot 的行为.  
基于 [tsugu-api-python](https://github.com/WindowsSov8forUs/tsugu-api-python) 实现后端的连接, 基于 [NoneBot-Plugin-Alconna](https://github.com/nonebot/plugin-alconna) 和 [nonebot-plugin-userinfo](https://github.com/noneplugin/nonebot-plugin-userinfo) 实现跨平台支持.  
插件可以在 NoneBot [插件商店](https://nonebot.dev/store/plugins)中通过以下命令安装.  

```bash
nb plugin install nonebot-plugin-tsugu-bangdream-bot
```

---

### **[Entari](https://arclet.top/tutorial/entari/)**

> Entari 是 Arclet Project 下一个基于 Satori 协议的即时通信框架

[entari-plugin-tsugu](https://github.com/kumoSleeping/entari-plugin-tsugu) 是由 kumoSleeping 维护的 Entari 前端插件, 由 Python 编写,直接集成了 [tsugu-b3](https://github.com/kumoSleeping/tsugu-b3), 基于 [tsugu-api-python](https://github.com/WindowsSov8forUs/tsugu-api-python) 实现后端的连接, 基于 [Alconna](https://arclet.top/tutorial/alconna/v1.html) 的命令匹配系统.  
本插件同时为 `QQ官方机器人` 提供支持, 为适配平台限制与其造成的用户需求, 行为上与主分支版本[稍有差异](https://github.com/kumoSleeping/tsugu-b3/blob/main/README.md#-feat).  
插件可以通过 Python 包管理器安装
```bash
pip install entari-plugin-tsugu
```

---

<h2 align="center">🛠️ 后端部署</h2>

通常情况下, 如果您是分布式部署用户, Tsugu 后端**不是必须部署**的, 当您默认部署好前端插件时, 将会先使用**公共API**.  
即使选择自建后端, 但我们仍然**建议您使用在User服务部分使用公共API**, 这样可以让用户体验到任何`Tsugu`客户端一次绑定, 多处使用的便利性.  

Tsugu 后端位于本仓库的 `backend` 目录下.

```bash
git clone git@github.com:Yamamoto-2/tsugu-bangdream-bot.git
cd tsugu-bangdream-bot
cd backend
```
后端部署需要 [NodeJS](https://img.shields.io/badge/nodejs官网-18.16.0+-green?style=flat-square) 18+ 环境以及 `npm` 等包管理工具

> Tsugu 后端服务独立启动前需要进行 npm install 安装依赖项, 其中值得注意的是, 在安装过程中, **请保证您的终端可以正常拉取 Github Release 的资源**, 否则会导致 pre-build 的包无法安装, 此时npm 会选择**第二种方案: 编译安装**

>如果您选择让 npm 自动进行编译安装, 在部分环境下 skia-canvas 的编译耗时可能特别特别长, 如果您系统没有 **rust 与基础的 C/C++ 编译环境**, 也会直接安装失败.

安装依赖
```bash
npm install --verbose
```

启动后端
```bash

npm start
```
> 部署完成后会默认开在 3000 端口, 根据选择的前端插件的配置方式, 将后端地址指向您自部署的后端地址即可.

使用 PM2 进行管理
```bash
npm install -g pm2
pm2 start ecosystem.config.js
```

### 排名数据源

在 `backend/.env` 中使用 `RANKING_SOURCES` 为各服务器填写地址列表，按列表顺序请求和回退，可以同时配置多个 GarupaSpeedTracker 实例及其他兼容接口的服务：

```env
RANKING_SOURCES='{"cn":["https://cn-a.example.com","https://cn-b.example.com","https://bestdori.com"],"jp":["https://jp.example.com"],"global":["https://cn-a.example.com"]}'
```

地址填写到 `/api` 之前，无需为数据源指定类别或名称。该列表用于活动档线、活动前十、月榜和歌榜；各服务需要提供对应的查询接口。前十查询会先尝试 V2 历史接口，再尝试同一地址的兼容接口；没有有效数据时继续下一个地址，V2 明确返回的成功空榜会保留。

服务器键为 `jp`、`en`、`tw`、`cn`、`kr`，`global` 用于月榜元数据。设置 `default` 可为所有未单独配置的查询指定统一列表，例如 `RANKING_SOURCES='{"default":["https://ranking.example.com"]}'`。未设置 `default` 的服务器继续使用内置配置；显式填写 `[]` 会禁用相应列表，不会追加内置数据源。修改 `.env` 后重启后端生效。

旧的 `RANKING_API_BASE_URL` 和源码中的地址别名仍然兼容；新配置的优先级更高。

机器人优先读取排名源的 `/api/events`，默认使用国服、日服的 SpeedTracker 地址，其他服也可以在 `RANKING_SOURCES` 中单独配置。新版接口会同时刷新活动日程、曲目和已采集的榜单编号。旧接口只提供日程时，机器人会再从 Bestdori 补齐其他资料。新活动即使缺少横幅或歌曲资料，也能用活动信息和歌曲 ID 展示分数。

歌榜优先使用本服的 `musicRankingIds`，其次使用本服的 `musics`。组曲只查询合计榜 `mid=1`。旧数据源缺失本服曲目时，其他服的歌曲 ID 只作为候选，分数始终向本服查询。歌榜前十默认在 SpeedTracker 缺数据时尝试 Bestdori。Bestdori 的普通档线接口会忽略歌曲 ID，因此歌榜档线查询会跳过该地址。歌榜请求不跟随重定向，按配置的顺序尝试下一个地址。

### 国服活动预测

在后端的 `PREDICT_SERVER_URL` 中填写 bangdream-predict 的基础地址，默认值为 `http://127.0.0.1:8000`。国服活动开打满 24 小时后，`ycx`、`ycxall`、`lsycx` 和活动报告只使用该服务返回的预测。计时按游戏开打时间计算，国服通常为北京时间 15 点。

模型需要足够的实测档线。未满 24 小时仍可查看实测分数和时速。服务超时、返回空值或数据不足时显示“暂无预测”，也不会用本地算法补画走势。其他服、月榜与歌榜保持原有算法。

实测档线与前十查询按配置的顺序请求各实例，跳过重定向。要让 Bestdori 为普通活动档线补缺，请将它放在 `RANKING_SOURCES` 的对应列表末尾。

### 内存监控

后端默认每 60 秒输出一条 `[MemoryMonitor]` 日志。可以通过环境变量调整：

```env
MEMORY_MONITOR=true
MEMORY_MONITOR_INTERVAL_MS=60000
DEBUG_REQUEST_BODY=false
```

重点关注以下字段：

- `rssMiB` 持续上涨但 `heapUsedMiB`、`externalMiB` 基本不变：优先排查 Canvas/Image 等原生内存。
- `heapUsedMiB` 持续上涨：优先排查 JS 对象、闭包、队列和监听器。
- `externalMiB` 或 `arrayBuffersMiB` 持续上涨：优先排查 Buffer 和二进制缓存。
- `runtime.imageRender.active`、`runtime.chart.active` 或 `runtime.http.active` 长时间不归零：存在未结束的渲染或请求。
- `runtime.chart.instances` 不归零：Chart.js 实例未完成销毁。
- `detachedContexts` 持续上涨：存在 V8 上下文未释放。

每条 `[Response]` 日志还会记录该请求开始到结束期间的 `rssΔ`、`heapΔ` 和 `externalΔ`。并发请求会相互影响这些差值，因此它适合定位可疑接口，不应单独作为泄漏结论。设置 `MEMORY_MONITOR=false` 可以关闭定时监控。

---

<h2 align="center">📚 文档</h2>

- [后端 API](https://github.com/Yamamoto-2/tsugu-bangdream-bot/blob/master/docs/api.md)
- ...

---
