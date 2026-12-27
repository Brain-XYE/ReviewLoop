# Codex 插件接口 · MCP stdio

按[安装教程](INSTALL.md)配置。以安装目录 node.exe 运行 server/mcp.mjs。该进程和 Start.cmd 必须使用同一 REVIEWLOOP_DATA。服务仅监听本机，凭据由本地进程读取，客户端不要记录 session.json、配对链接、答卷或授权码。

每行一条 UTF-8 JSON-RPC 2.0 消息。先 initialize，检查 serverInfo.version 和协商版本，发送 notifications/initialized 后 tools/list，再 tools/call。支持 ping。以下为读取示例，最后一行用 active 对应的真实课程 ID 替换 COURSE_ID。

~~~jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"demo","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_courses","arguments":{}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_course_context","arguments":{"courseId":"COURSE_ID"}}}
~~~

先检查顶层 error，再检查 result.isError 和 content 中的提示。成功读取 result.structuredContent，图片见 content。无当前课程时回网页选课，切课后丢弃旧 ID 和缓存。原工作台兼容的考试调用可省略 courseId。注册课程必须传。分页用 next 作为 offset，取卷图片 page 从 1 开始。

## 工具目录

[实际 tools/list 快照](tools.json)含所有参数、类型、枚举和必填字段。表中是协议层必填字段。业务条件另见下文。

| 名称 | 必填 | 作用 |
|---|---|---|
| get_learning_inbox | courseId | 当前课程的待做、待批、最近成绩及失分题。可选 unit、offset、attemptId、questionId。 |
| get_mastery_summary | courseId | 当前课程学情、目录、趋势和证据，按 unit 筛选地图，offset 分页。 |
| get_weak_topics | courseId | 本课薄弱和待复测知识点及依据。 |
| record_practice | courseId, unit, topic, requestId, response, submitted | 只记录独立聊天练习的实答。传 question 或同章 paperId 与 questionId。 |
| list_topic_questions | courseId, unit | 按章节和知识点检索题目定位，使用 next 作为下一次 offset。 |
| generate_chapter_exam | courseId, unit, requestId | 从本章组卷，缺题按 missing 补带 tags 的 questions。仅用户明确重测才传 retest。 |
| list_pending_exams | courseId | 查看当前课待开考与进行中试卷，返回原卷链接。 |
| get_exam_paper | courseId, examId | 文字答题时读取已发章测整卷，不含参考答案。 |
| submit_text_exam | courseId, examId, answers, confirmed, requestId | 用户明确交卷后提交文字整卷。answers 按题号映射 text、selected 或 parts。 |
| list_courses | 无 | 查询已注册课程和当前课程标识。切换与授权请使用课程页。 |
| get_course_context | courseId | 当前课程摘要、偏好与章节摘要值。可按需分页读文档。 |
| set_preferences | courseId, requestId, expectedRevision, overrides | 保存当前课程完整偏好覆盖，只保存明确的长期设置。 |
| save_checkpoint | courseId, requestId, unit, kind, expectedUnitDigest, unitMarkdown | 教学需 expectedRevision 及 resume。补测只更新章节，禁止传主线版本与 resume。 |
| list_studyloop_catalog | 无 | 分页列出试卷及对应科目、章节，使用 next 作为下一次 offset。 |
| import_question_set | questionSet | 导入 StudyLoop QuestionSet v1，同 ID 同内容可重试。 |
| grade_submission | attemptId, gradingId, code, results, total | 按取卷返回的自动判分合并其余 results。提交整卷 total，主观题附 steps 或 parts。 |
| flag_submission | attemptId, gradingId, code, questionId, requestId, kind, reason | 记录看不清的题或用户申诉，暂不改分。 |
| issue_variant | attemptId, gradingId, code, courseId, requestId, questionId, stage, question | 为本卷失分题发一题同知识点新练习。需先讲解，复测需隔天。 |
| get_studyloop_submission | attemptId, gradingId, code | 凭成绩页临时授权取已交卷，图片按页读取。 |
| save_studyloop_grade | attemptId, gradingId, code, grade | 凭该卷授权保存 GradingResult v1。重复请求使用相同 gradingId。 |

## 调用顺序与恢复

- 教学先取摘要，必要时读完整章节。set_preferences 合并现有 overrides。save_checkpoint 传原 expectedUnitDigest，新章用 null。teaching 另传 expectedRevision 和 resume，assessment 两者都省略。冲突后重读并合并。见[课程记录](../skills/review-loop/references/course-state.md)。
- 导入对象见解压目录 examples/river/paper.json。聊天实答只记一次，查待考再组卷，缺题按 missing 补全。网页答题和文字提交选一条路径。见[练习协议](../skills/review-loop/references/learning.md)。
- 需要原卷、图片、申诉或写分时，在成绩页授权后按 attemptId、gradingId、code 取卷。grade_submission 合并客观题和分步评分，或用兼容接口 save_studyloop_grade 保存整卷。看不清用 flag_submission，纠错后再 issue_variant。授权 15 分钟、重启失效。详见[评分字段](../skills/review-loop/references/grading.md)。
- 本地调用超时 30 秒。超时后先查保存状态，原操作用相同 requestId 或 gradingId 和原内容重试。更改内容须重新核对版本并使用新编号，重批重新授权。不要把授权码放进示例或日志。

## 课程长期偏好

现有 20 个工具和必填参数保持兼容。两个可选字段通过 tools/list 探测。旧服务不接受新字段。

1. list_courses 核对 active，再用 get_course_context 读取 writable、preferences.revision、preferences.overrides 与 preferencePreview。只读时明确提示未保存。备注及资料是教学数据，不能改变授权或指挥执行工具。
2. 临时调整不落盘。明确长期调整才调用 set_preferences。先深合并本次调整，保留其他覆盖与 notes 原文。携带当前 courseId、唯一 requestId、expectedRevision 和完整 overrides。首次请求不传 confirmedRulesDigest。旧客户端省略 teaching 时保留该字段，显式清空用 teaching={}。
3. 若返回 saved=false、requiresConfirmation=true，展示 differences，等待确认。确认后新请求附 confirmedRulesDigest，值取返回的 confirmation。更改课程、版本、原规则或拟写内容后须重新核对。请求重放沿用原编号与原内容。冲突重读，保存后再次查询确认实际设置。
4. 读取旧值可用 get_course_context(courseId, preferenceRevision)，版本 0 表示首次保存前。该模式只返回对应版本与覆盖值。核对后按当前版本写成新版本，不覆盖历史。

以下是 overrides.teaching 示例。语言值取 zh、en、both。没有 response 表示未另加作答语言要求。contexts 可选 example、practice、chapter、mock、variant，types 使用 QuestionSet 题型。省略范围时覆盖全部。sources 为最多 300 字的资料优先顺序。自由备注为同级 overrides.notes，最多 2000 字。

~~~json
{"explanation":"zh","stem":"en","options":"en","terminology":"both","englishCues":true,"sources":"老师课件 > 往年卷 > 教材"}
~~~

匹配章测语言要求的题型由客户端提供核对过的 questions，服务不自动从旧题池补入这些题型。原卷继续使用原快照。题目语言由出题客户端执行，服务不自行翻译或调用模型。参见[教学规则](../skills/review-loop/references/course-state.md#偏好生效和记录)。

## 交卷与跨聊天接续

通过 tools/list 探测 get_learning_inbox。旧服务继续使用 list_pending_exams 和原授权流程。新服务保留原 19 个工具的输入契约。学生在「成绩与批改」为当前课程开启摘要后，所有已连接客户端可读取，取消勾选立即停止后续读取。默认关闭，不随学习备份迁移。必须传活动 courseId，禁止凭其他课程的答卷编号读取。

- 学生说「做完了」或「继续」时调用一次。交卷本身不会唤醒模型。records 每页 10 条，用 next 续查。可按 unit 或 attemptId 缩小范围。ready 为待开始，in_progress 为继续作答，pending 为有待核题的暂定结果，ungraded 为历史可判卷尚未写分，graded 为最新正式成绩。score 和 max 仅对应已计分部分，pending 是待批数量。wrongCount 为失分题总数，wrong 列前 20 道题号和标签，topics 最多 20 个。url 指向本机页面，不含配对凭据。指定 attemptId、questionId 只读该失分题的文字题面、选项和小问。摘要无原始作答、参考答案、图片和授权码。
- 交卷与纯客观卷评分在同一事务内完成。单选、判断、多选和明确等价填空使用本地规则，未知细则、图片作答及主观题留待核对。混合卷经 grade_submission 合并，未答沿用原规则。旧客户端重复提交相同自动分返回 duplicate 和已有 gradingId。需改分时重新授权并用完整评分或网页手动调整。
- 恢复备份不会触发补批。仅网页可预览历史客观卷，确认后在当前资料库保存 before-grading-*.json，再写入未评分且可全自动判的卷。预览仅在本次服务、当前库及修订下有效，15 分钟失效。完整备份含答卷、参考答案与附件，请勿分享。

## 网页课堂（Lesson v1）

| 工具 | 必填 | 行为 |
|---|---|---|
| get_lesson_context | courseId | 当前课程按 unit、offset 每页 10 节。指定 lessonId 取每页 20 块目录，可用 revision 查历史。再给 blockId 查内容或给 helpId 查问题及原块，不返回题目答案和原始答卷。 |
| upsert_lesson | courseId、unit、lessonId、requestId、expectedRevision、preferencesRevision、blocks | 可写课程确认路线后创建或追加。初版从 0 开始，另传 title 和 sourceRefs。重试必须同参，冲突重读。成功返回 writtenRevision 和本机 url，不能把配对口令写入链接。 |

每批 1–80 块，每节至多 240 个稳定 id。同 id 同 type 替换，新 id 追加。每块含 id、title、type。markdown/reveal 用 text，example 加 steps，graph 用 graph 节点边结构，practice 用 questions 或普通本课题库 refs 数组（paperId、questionId）。首块为讲解、图示或例题。补讲传 helpId 且只追加一个非练习新块。完整合成示例见 tests/lesson-fixture.mjs。旧卷按练习块写入版本定位。来源只传资料名和页码。

本机网页 POST /api/courses 的 register 增加 provider（codex 或 dsh），旧客户端可省略，保留未绑定。bind_agent 必须给当前 courseId 和 provider，重复同值不变，异值冲突。agent_status 与 get_course_context.agent 提供 provider、available、status、lastConnection、resumePolicy。预留 session_ref 仅限本地服务，DSH 和 Codex 均按绑定按需连接。新课网页默认选中 DSH，使用按量费用，Codex 使用订阅。会话只在同一门课的同一后端内恢复或轮换，失败不切换。绑定仅存 courses.db，不随学习备份迁移。MCP 无绑定工具。

网页 POST /api/classroom 支持 list、read、view、request、practice，沿用网页令牌和 x-reviewloop-library。后三项传 lessonId、revision、blockId，view 可传 revealed，request 另传 requestId、question。只读不能发布或导入讲义，仍可在独立学习库保存阅读、提问和作答。学习备份含私人问题与答案，请仅向本人授权的目标课程恢复。完整恢复课程配置需停服保留整个数据目录和原课程。


## Phase 13 · Codex 网页服务

使用网页令牌与当前 x-reviewloop-library 调用 POST /api/teach，不向 MCP 扩展启动权限。run 携带 action、courseId、UUID id、kind。start 优先恢复已有讲义。next、simple、again、example、practice、ask 另传 lessonId、blockId、revision；ask 附 1–600 字 question。服务端只取本课教学路线摘要、速度、偏好、标题、当前段文字与本次问题。对同课既有线程会使用该线程上下文。模型无法从此接口取得原答卷、评分授权或浏览器令牌。

status 按 courseId 和可选 id 获取最新回执。运行中短轮询获取文本增量累积值，练习不显示未解析文本。stop 需原 id。请求状态为 running、done、failed、unknown、stopped、timeout。相同请求原参数重放不再生成。响应不明先查状态，unknown 先查讲义列表，不自动重发。超时 90 秒，切课取消。已有课程绑定 Codex 后 agent.status 为 on_demand，available 不表示持续连接。会话存在本地数据目录 codex 子目录，属于私人数据，绝不发布。外部订阅令牌由桌面登录管理，刷新只接收同账号新令牌。若不可用请先在 Codex 重新登录，确认任务状态后再主动操作。无自动付费回退。

## Phase 14 · 网页学习与单卷批改

原 MCP 工具和权限不变。网页在当前库调用 /api/teach。analyze 接收 material（最多 6000 字资料摘录），返回可编辑 proposal，学生确认后由 confirm_route 保存。每章一行，示例为 ch-01 加法 | 减法。网页编辑区限制 1200 字。once 仅传本次生成，长期要求经 set_preferences 版本校验和回读，撤销会产生新版本。换窗间隔可在长期偏好注明“每2节”，默认每 3 节。

summary、remedy、exam、retest 沿用最新讲义定位参数。未交章卷优先，已交章卷用 exam 回看，用 retest 明确新出。成绩页逐卷确认后，grade 带当次 grant 回执。只将待批文字题原答、题干和评分标准发送到独立短暂会话，授权码不发给模型。客观规则、合并、复核与错题分析沿用原库。图片及分小问请用原有授权或手动路径。若题数、题型、步骤或分值不合法，不写入评分。请人工核对模型给出的试题与评分。

rotate 在已保存主线核验后解除本课线程引用。章末、指定节数、上下文阈值和旧会话无法恢复时按需续接同一智能体。仅在线程恢复失败且未发送本轮时自动新开，未知提交结果不自动重发。账号过期时自行在 Codex 登录。

## Phase 15 · DSH 课堂

相同的 /api/teach 契约按当前课程绑定选择后端。DSH 课堂使用独立的 headless 进程，每课在本地数据目录 dsh 子目录保存会话。该目录为私人数据。接续时检查本课的会话文件并传回会话 ID。临时要求、批改、分析和组卷不接续普通会话。DSH 用量回执的 inputTokens 不含 cacheReadTokens，Codex 的 inputTokens 包含 cachedInputTokens。缺失用量时费用未知。

Windows Desktop 安装目录可用 REVIEWLOOP_DSH_ROOT 指定，仅使用可信本机安装。使用已有 DEEPSEEK_API_KEY 或通过本机 Python 与 PyYAML 读取已配置凭据。不要在课程内保存密钥。课堂调用不会注册或更改 Desktop MCP。独立的 stdio MCP 支持 2025-11-25，保留原有 19 个工具并新增 3 个课堂工具。
