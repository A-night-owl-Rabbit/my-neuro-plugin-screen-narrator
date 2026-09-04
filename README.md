# 屏幕转述（Screen Narrator） v1.0.0

> [my-neuro(肥牛)](https://github.com/morettt/my-neuro) 社区插件发布仓库 · 需要一个视觉模型 API · 当前版本：1.0.0

**my-neuro** 生态下的 **live-2d 社区插件**：在用户每次发话前自动截取桌面截图，由**独立视觉模型**转述为中文文字，并通过 system prompt 注入主对话上下文，让主 LLM 在不破坏对话历史的前提下感知用户屏幕。

## 这是什么？（给完全没接触过的小白）

- **插件**：给肥牛加功能的"扩展包"，放进插件文件夹、重启一次就生效
- 装上它，肥牛就**长了一双能随时看你屏幕的眼睛**：你每次跟她说话前，她会自动截一张屏幕画面，让一个"看图 AI"用文字描述屏幕上正在发生的事，然后她就能知道你在干嘛了
- 效果：你在看视频时说「这个真搞笑」，她知道你在看什么视频；你写代码时抱怨一句，她知道你在折腾什么项目——不需要你解释半天
- **隐私提示**：截图会发送到你配置的视觉模型服务商；失败时静默跳过，绝不会卡住你的消息

## 功能概览

| 能力 | 说明 |
| --- | --- |
| **自动截图** | 用户发话前通过 Electron IPC 调用 `take-screenshot` 获取当前桌面截图 |
| **独立视觉模型** | 与主 LLM 完全隔离，使用 OpenAI 兼容 API 调用视觉模型（如 Qwen-VL 系列），避免并发冲突 |
| **System Prompt 注入** | 转述结果通过 `addSystemPromptPatch` 注入，不写入对话历史，主 LLM 可感知屏幕上下文 |
| **触发来源过滤** | 可限制仅 `voice` / `text` 等来源触发，避免不必要的截图 |
| **间隔复用** | 支持 `min_interval_ms`，间隔内复用上次转述，节省 token 与 API 调用 |
| **失败不阻塞** | 截图或视觉模型失败时静默跳过，**不会阻塞用户消息发送** |

---

## 工作流程

```
用户发话（voice / text）
        │
        ▼
[screen-narrator] onUserInput
        │
        ├─ 检查 enabled / trigger_sources / 视觉模型配置
        ├─ 截取桌面截图（base64）
        ├─ 调用独立视觉模型 API（narration_prompt + 截图）
        └─ addSystemPromptPatch 注入转述 + injection_prefix
        │
        ▼
主 LLM 收到带屏幕上下文的 system prompt，正常回复用户
```

**设计要点**：

- 视觉模型与主 LLM **分离**：主对话走主模型，屏幕转述走专用视觉模型，互不抢占。
- 转述内容作为 **system prompt 补丁**，不污染用户/助手消息历史。
- 任何异常均被捕获，保证用户发话流程始终畅通。

---

## 环境要求

- **my-neuro live-2d** 插件框架 `>= 1.0.0`
- **Electron** 环境（依赖 `ipcRenderer.invoke('take-screenshot')`）
- **视觉模型 API**：必须支持 OpenAI 兼容的 `chat/completions` 多模态接口（图片 + 文本），例如：
  - Qwen2.5-VL / Qwen3-VL（硅基流动等）
  - Gemini Vision
  - GPT-4o 等带视觉能力的模型
- **运行时依赖**：无额外 npm 依赖，开箱即用

---

## 安装教程

**方式一（推荐）：WebUI 插件广场一键安装**

1. 打开 my-neuro 的 WebUI 控制面板 → 「广场」→ 插件广场
2. 找到本插件，点击安装（已装过则点更新）
3. 重启 Live2D 桌宠

**方式二：手动安装**

将整个插件目录放到 my-neuro 的社区插件路径下：

```text
live-2d/plugins/community/screen-narrator/
```

目录内应包含 `index.js`、`metadata.json`、`plugin_config.json`。无需 `npm install`。

在 my-neuro 插件管理中启用本插件，配置好视觉模型的 API 地址与 Key 后重启或热重载即可。

> 若从内置插件目录迁移：内置版位于 `plugins/built-in/screen-narrator/`，社区版路径为 `plugins/community/screen-narrator/`，二者代码相同，择一启用即可。

**视觉模型 Key 怎么拿（以硅基流动为例）**：

1. 打开 [siliconflow.cn](https://siliconflow.cn) 注册账号并充值（视觉转述每次只花几分钱）
2. 在「API 密钥」页新建一把 Key 并复制
3. 粘贴到插件配置的 `vision_model.api_key`；模型名保持默认 `Qwen/Qwen3-VL-32B-Instruct` 即可

---

## 配置说明（`plugin_config.json`）

| 配置项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `enabled` | bool | `true` | 是否启用屏幕转述 |
| `trigger_sources` | string | `voice,text` | 触发来源，逗号分隔。留空则任何来源都触发 |
| `image_detail` | string | `high` | 传给视觉模型的 `image_url.detail`：`low` / `high` / `auto` |
| `request_timeout_ms` | int | `90000` | 视觉模型 API 超时（毫秒），超时则跳过本轮注入 |
| `min_interval_ms` | int | `0` | 两次转述最小间隔。`0` = 每次发话都重新截图；大于 0 则间隔内复用上次结果 |
| `vision_model.api_url` | string | 硅基流动地址 | OpenAI 兼容 `chat/completions` 完整 URL |
| `vision_model.api_key` | string | `""` | 视觉模型 API Key（**请自行填写，勿提交到公开仓库**） |
| `vision_model.model` | string | `Qwen/Qwen3-VL-32B-Instruct` | 模型名，**必须是视觉模型** |
| `narration_prompt` | text | 见配置文件 | 发给视觉模型的转述指令，可调整描述风格与详细程度 |
| `injection_prefix` | text | 见配置文件 | 注入主 LLM 时的前缀引导语 |
| `max_narration_chars` | int | `2200` | 转述结果最大字符数，`0` 表示不截断 |
| `response_max_tokens` | int | `800` | 视觉模型 `max_tokens`，建议 800~1000 |

### 编辑 JSON 时的编码

若使用记事本等保存为 UTF-8 带 BOM，可能导致主程序解析 `plugin_config.json` 报错。建议使用 VS Code 等编辑器保存为 **UTF-8（无 BOM）**。

### 隐私 / 敏感数据

- **`vision_model.api_key` 为敏感字段**：仓库内的 `plugin_config.json` 模板中 `api_key` 默认为空，请在本机配置，**切勿提交真实 Key**。
- 截图内容会发送到你配置的视觉模型服务商，请注意服务商隐私政策。
- 转述结果会注入主 LLM 的 system prompt，若屏幕含敏感信息，可在 `narration_prompt` 中要求模型省略或脱敏。

---

## 仓库结构

| 文件 | 说明 |
| --- | --- |
| `index.js` | 插件入口：`onUserInput` 截图 → 视觉模型转述 → system prompt 注入 |
| `metadata.json` | 插件元数据（名称、版本、描述） |
| `plugin_config.json` | 配置模板（API Key 留空，需用户自行填写） |
| `.gitignore` | 排除日志、本地运行时目录等 |

---

## 与主 LLM 的配合建议

- **注入前缀**（`injection_prefix`）已默认告知主 LLM：转述内容是「用户身边发生了什么」的旁白，而非用户主动展示的内容；除非用户明确询问屏幕，否则不要主动复述细节。
- 若主 LLM 已有截图工具（如 `take_screenshot`），本插件提供的是**被动、低开销的屏幕感知**，适合在用户随口聊天时自动带入上下文。
- 视觉模型选型建议：优先选支持中文、响应较快的 VL 模型；`image_detail=low` 可显著省 token。

---

## 使用教程（照着做就行）

1. 配好视觉模型 API 地址与 Key，重启桌宠
2. 正常聊天即可——它是全自动的，不需要任何指令
3. 验证：打开一个有明显内容的窗口（比如一篇带图的文章），对肥牛说「你知道我现在屏幕上是什么吗」，她应该能描述出来
4. 嫌转述太频繁费钱？把 `min_interval_ms` 设大一点（如 60000 = 一分钟内复用同一次转述）

## 常见问题（FAQ）

- **装了但肥牛"看不见"我的屏幕？** 确认 `vision_model.api_key` 已填、模型名是支持图片的 VL 模型（纯文本模型会失败且静默跳过）；再确认插件已启用并重启过。
- **每次说话都会截图吗？费钱吗？** 默认每次都截；设 `min_interval_ms` 后间隔内复用，token 开销大幅下降；`image_detail=low` 也能省不少。
- **截图会存下来吗？会上传到哪？** 截图不落盘，只发送给你自己配置的视觉模型服务商；请自行评估该服务商的隐私政策。
- **屏幕上有密码/隐私内容怎么办？** 可在 `narration_prompt` 中加一句"如出现密码、账号等敏感信息请省略"；或暂时在插件管理里停用本插件。
- **主 LLM 会突然复述我屏幕内容吗？** 不会主动。注入前缀已告知它这是"旁白"，除非你问起，否则它不会主动念叨屏幕细节。

## 故障排查

1. 日志搜 `screen-narrator` 或 `转述`，可看到截图与视觉模型调用的记录与报错
2. 报 401/404：检查 Key 与 URL（需为完整 `chat/completions` 地址）；模型名必须带视觉能力
3. 还有问题请到 [本仓库 Issues](https://github.com/A-night-owl-Rabbit/my-neuro-plugin-screen-narrator/issues) 提问

## 更新与卸载

- **更新**：插件广场点更新，或手动覆盖 `community/screen-narrator/` 后重启
- **卸载**：WebUI「插件管理」停用并删除 `live-2d/plugins/community/screen-narrator/` 文件夹即可

## 版本记录

### v1.0.0

- 首次发布：用户发话前自动截图 → 独立视觉模型转述 → system prompt 注入。
- 支持触发来源过滤、转述间隔复用、超时与长度兜底。
- 失败静默降级，不阻塞用户消息。

---

## 想邀请你，做这只小牛的"云饲养员"

做这个桌宠的初衷，其实是因为自己一个人工作学习的时候，总觉得屏幕里空落落的。看到大家都在使用，我就觉得熬夜写代码、调教 AI 的日子都亮闪闪的。

不过，肥牛现在还在长身体（其实是我想给它做更多有趣的插件），养一只数字小牛其实也挺"费草"的哈哈。

如果你在这只小肥牛这里获得过哪怕一秒钟的治愈，或者觉得它算个合格的桌面搭子，要不要考虑成为它的"云饲养员"呀？

你的每一次充电，都不是在打赏我，而是在给这只肥牛注入一点点魔法值。让它能变得更聪明、更通人性、能听懂你更多的碎碎念。

不用有压力哦！你愿意打开它，就是对我最大的鼓励啦。如果刚好有余力，就请肥牛喝瓶快乐水叭，它会记住你的味道的！

爱发电 [https://ifdian.net/a/0923A](https://ifdian.net/a/0923A)

---

## 许可证

本项目采用 **CC BY-NC-ND 4.0** 许可证。
