# Windows x64 安装、升级与恢复

## DSH 学习与隐私

先启动 Start.cmd。在课程页用独立练习目录试用，确认课程名和路径后选择 DSH。新课默认 DSH，旧课未绑定时先确认。绑定后不自动切换。浏览讲义、答题和查看结果无需调用模型。网页课堂和 DSH 客户端接入可分别使用。

- 网页课堂需要可信的 Windows DeepSeek Harness Desktop 安装。默认查找 D:\dsh，其他位置请在启动进程中设置 REVIEWLOOP_DSH_ROOT 指向含 DeepSeek Harness.exe 的目录。使用 DEEPSEEK_API_KEY，或通过 Python 和 PyYAML 读取当前用户已有的 DSH 凭据。不要把密钥写入项目。桌面客户端升级可能影响兼容性。
- 在 DSH 对话里使用时，按客户端支持的项目配置添加 stdio MCP。命令为安装目录 app 下的 node.exe，参数为 server/mcp.mjs 的绝对路径，环境变量 REVIEWLOOP_DATA 指向与 app 同级的 data。使用绝对路径。将 app/skills/review-loop 复制到独立项目技能目录。重开会话，核对 22 个工具及当前课程。安装器不修改客户端配置。
- 发起教学会将请求及所选上下文交给对应服务。DSH 按量计费，设置中可查看估算和设置提醒。提醒默认关闭，不能保证封顶。无回执时费用未知。断线先检查已保存结果和用量，再决定是否重试。登录失效或余额不足时先在原客户端处理。保护 data、会话、备份和课程目录，勿上传。
- 客观题可按答案自动评分。主观题取卷与附件需授权。未作答、看过讲解均不代表掌握。


## 首次启动

1. 准备本机普通用户可写目录和近期 Chrome 或 Edge。安装包自带 Node.js，无需 npm。Codex 仅用于 AI 功能。使用可信来源的 ZIP 和 SHA256SUMS.txt，进入下载目录运行以下命令，比对同名行的全部 64 位。不同则停止。校验值不能代替发布者签名。

~~~powershell
Get-FileHash .\ReviewLoop-2.0.0-win-x64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
~~~

2. 右键全部解压到新的短路径。不要在压缩包里运行。双击 Install.cmd，完成后从打开的目录双击 Start.cmd。无需管理员权限。遇到系统安全拦截先核对来源，当前包未签名。
3. 保持控制台开启。首页出现后打开图论示例，或按[手册](MANUAL.md)试用解压目录的 examples/river。退出前等自动保存，再在控制台按 Ctrl+C。以后按 Win+R 输入 %LOCALAPPDATA%\ReviewLoop\app，再双击 Start.cmd。
4. 页面失联先检查控制台及 http://127.0.0.1:43127/health，正常返回 ok 为 true 和版本。重启后从新页面进入。端口占用时在 app 文件夹打开 PowerShell，执行下列命令。待同步数据留在原浏览器和端口，优先恢复原端口。

~~~powershell
$env:REVIEWLOOP_PORT='43128'
.\Start.cmd
~~~

## 可选的 Codex 接入

先关闭 Codex，备份自己的 config.toml。安装后的 app/Codex.txt 给出本机专用路径，按其中说明追加独立配置段，已有同名项先比对。需要教学时按说明复制 review-loop 到选用的技能目录，保留 review-mode 和既有修改。不要分享 Codex.txt。启动工作台，重开客户端，选 review-loop，要求列出课程并核对当前名称。读不到时检查服务、配置段和 REVIEWLOOP_DATA 是否一致。授权批改会把指定答卷及所取图片提供给客户端，按需使用。

## 更新、回退和卸载

- 从设置逐库导出。停服并退出已连接的 DSH 或 Codex，另存 %LOCALAPPDATA%\ReviewLoop 下的 data（排除 session.json）及外部课程含 .review。开发版 .local 不自动迁移。
- 解压新包后运行 Install.cmd。安装器备份 data 到同级 backups 下的数字目录，替换 app。不要在 app 里放课程。若报告程序被修改，先保存个人变更，核对原安装包后恢复受改文件。不要手改 installed.json。启动后核对版本、当前课、草稿及最新成绩。手动接入的技能需单独比对更新。
- 回退时停服，另存升级后的数据。用对应版本 Uninstall.cmd 移除程序，保留数据。将 data 改名留存，把升级前数字备份目录复制到同级命名 data，重新安装匹配的旧包再启动。外部课程必要时也从同一时间点副本恢复。不要用旧程序直接打开新版库。
- 仅卸载时撤回自己添加的 Codex 配置和技能，停服后在解压目录运行 Uninstall.cmd。data、backups、外部课程均保留。缺库、文件损坏或分数异常先停写并保留副本。反馈仅提供版本、匿名步骤和现象，不附个人路径或数据。
