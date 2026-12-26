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
- 网页交卷授权后按 attemptId、gradingId、code 取卷。grade_submission 合并客观题和分步评分，或用兼容接口 save_studyloop_grade 保存整卷。看不清用 flag_submission，纠错后再 issue_variant。授权 15 分钟、重启失效。详见[评分字段](../skills/review-loop/references/grading.md)。
- 本地调用超时 30 秒。超时后先查保存状态，原操作用相同 requestId 或 gradingId 和原内容重试。更改内容须重新核对版本并使用新编号，重批重新授权。不要把授权码放进示例或日志。
