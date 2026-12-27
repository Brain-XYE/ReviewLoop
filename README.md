# ReviewLoop 2.0.0

## DSH 学习与隐私

先启动 Start.cmd。在课程页用独立练习目录试用，确认课程名和路径后选择 DSH。新课默认 DSH，旧课未绑定时先确认。绑定后不自动切换。浏览讲义、答题和查看结果无需调用模型。网页课堂和 DSH 客户端接入可分别使用。

- 网页课堂需要可信的 Windows DeepSeek Harness Desktop 安装。默认查找 D:\dsh，其他位置请在启动进程中设置 REVIEWLOOP_DSH_ROOT 指向含 DeepSeek Harness.exe 的目录。使用 DEEPSEEK_API_KEY，或通过 Python 和 PyYAML 读取当前用户已有的 DSH 凭据。不要把密钥写入项目。桌面客户端升级可能影响兼容性。
- 在 DSH 对话里使用时，按客户端支持的项目配置添加 stdio MCP。命令为安装目录 app 下的 node.exe，参数为 server/mcp.mjs 的绝对路径，环境变量 REVIEWLOOP_DATA 指向与 app 同级的 data。使用绝对路径。将 app/skills/review-loop 复制到独立项目技能目录。重开会话，核对 22 个工具及当前课程。安装器不修改客户端配置。
- 发起教学会将请求及所选上下文交给对应服务。DSH 按量计费，设置中可查看估算和设置提醒。提醒默认关闭，不能保证封顶。无回执时费用未知。断线先检查已保存结果和用量，再决定是否重试。登录失效或余额不足时先在原客户端处理。保护 data、会话、备份和课程目录，勿上传。
- 客观题可按答案自动评分。主观题取卷与附件需授权。未作答、看过讲解均不代表掌握。


Windows x64 单用户复习工作台。用课程资料确定路线，按章练习，保存答卷、评分和订正，再根据剩余时间调整复习计划。

**[下载 Windows x64 安装包](https://github.com/Brain-XYE/ReviewLoop/releases/download/v2.0.0/ReviewLoop-2.0.0-win-x64.zip)** · [SHA-256 校验值](https://github.com/Brain-XYE/ReviewLoop/releases/download/v2.0.0/SHA256SUMS.txt) · [v2.0.0 发布说明](https://github.com/Brain-XYE/ReviewLoop/releases/tag/v2.0.0)

安装包内含 Node.js，无需另装。请先核对 SHA-256，完整解压后运行 Install.cmd。当前安装包未签名。

![首次启动的学习仪表盘](docs/home.png)

## 先做一份卷

1. 校验 ReviewLoop-2.0.0-win-x64.zip，完整解压，运行 Install.cmd。在打开的目录双击 Start.cmd，保持控制台开启。详见[安装、升级与卸载](docs/INSTALL.md)。
2. 点击「打开图论示例」，作答后等自动保存，关页重开继续。交卷后在「成绩与批改」评分。也可复制[示例课](examples/river/notes.md)，确认[路线](examples/river/route.md)，导入[随堂测](examples/river/paper.json)。
3. 接入 Codex 后可以说「先核对我的课程和进度，按中档讲一个知识点，等我作答再批改」。默认章测 10 道选择加 5 道大题。未交卷优先续答，补测保留主线停点。看过讲解和独立答对分开记录。参见[使用手册](docs/MANUAL.md)。

## 数据与实现

React 工作台通过本机回环服务访问 SQLite 及附件。课程 .review 保存偏好、路线和教学停点。Node.js 提供本地服务和 [MCP 工具](docs/MCP.md)。本地做题和手动评分无需模型密钥。使用 AI 需要自己的客户端和访问权限，交卷后由用户单独授权取卷。数据未加密，勿共享配对链接、凭据、授权码或备份。

[开发与验收](docs/DEVELOPERS.md) · [更新日志](CHANGELOG.md)。后续方向为资料分析、教学体验和可选的多设备备份。

## 致谢与许可

感谢 [DarthSea/StudyLoop 3.0.3](https://github.com/DarthSea/StudyLoop/tree/06b03ab9052eacbedbdd1abdee9d82467cdbbca6) 的题库、答题、成绩页面及协议。保留 [MIT 原文](LICENSE.StudyLoop)、[第三方声明](THIRD_PARTY_NOTICES.txt)、[Node 许可](packaging/LICENSE.Node)与[字体许可](packaging/LICENSE.KaTeX-Fonts)。ReviewLoop 增加 Windows 安装、本机存储、课程隔离、章测接续、评分联动、学情与计划。教学技能改编自 review-mode 1.1.1。

ReviewLoop 自主开发部分及本项目复用、改编的 review-mode v1.1.1 内容采用 MIT 许可证，Copyright (c) 2026 Brain-XYE。见[项目许可](LICENSE)与[技能许可](skills/review-loop/LICENSE)。该授权仅涉及本项目所含内容，原独立仓库的其他内容不在授权范围内。第三方组件适用各自的许可。
