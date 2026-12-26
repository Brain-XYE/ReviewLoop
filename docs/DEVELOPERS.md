# 开发与验证

从独立源码目录运行。使用 Windows x64、Node 24.19.0、npm、Chrome 或 Edge。打包固定该 Node 版本以匹配随附许可。检查候选包使用 Python 3.11+ 和系统 tar.exe。

~~~powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
npm.cmd test
node tests/codex.mjs
node tests/soak.mjs
npm.cmd run package:win
node tests/install.mjs
python packaging/release.py
~~~

源码启动用 Start-ReviewLoop.cmd，修改源码后重新构建并重启。测试生成 .test-data，浏览器可用 REVIEWLOOP_CHROME 指定。Codex 集成另需 codex.exe，测试创建独立 CODEX_HOME。长记录测试之后可用 tiktoken 和本地 o200k_base 缓存运行 python tests/tokens.py。升级回归另需在 release 放入已校验旧包，运行 node tests/install.mjs --upgrade（0.8）或追加 --beta（0.9）。

## 模块边界

- Vite 构建 dist 和 .runtime/local.js。src/model.ts 和 protocol.ts 定义题卷，reviewProtocol.ts 约束评分。src/storage.ts 管理客户端持久化，改动后验证待同步操作、冲突和同号重放。
- server/start.mjs 管理配对和切课。开发默认 .local，可用 REVIEWLOOP_DATA 指向隔离目录。REVIEWLOOP_PORT 默认 43127。GET /health 只返回运行状态与版本。请勿暴露到局域网。
- server/courses.mjs 管理 courses.db、授权和课程 .review，server/store.mjs 管理学习库、迁移和附件。变更迁移需验证旧库备份、失败回滚、异常退出和重复请求。勿在日常库调试。
- server/mcp.mjs 声明 stdio 接口。新增工具同步更新 server/tools.mjs 或 start.mjs 中的分发、课程约束、输入校验和技能说明。将 tools/list 返回的 result.tools 保存为 tools.json，更新 [MCP 文档](MCP.md)与测试。
- server/learning.mjs 和 grading.mjs 分别处理练习章测和评分。src/mastery.ts 聚合独立证据，server/planner.mjs 生成日程。草稿、快照、重批历史及教学停点分别验证。

## 本地候选

packaging/build.mjs 生成独立 Windows ZIP，setup.mjs 负责安装、备份和撤回。packaging/release.py 从项目根运行，检查安装包、按 source-files.txt 生成源码包并写 release/SHA256SUMS.txt。新增文件须人工审查后列入清单。仅使用合成夹具。不要打包整个开发目录。发布前核对上游声明、自有许可和技能再分发授权。版本变更须同步清单、锁文件、服务、设置、技能、打包器、文档和测试。
