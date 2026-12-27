# 本地练习与章测

所有工具都带当前 courseId。章节 unit 用 ch-01 等实际编号。写操作使用唯一 requestId，网络中断先查状态，重试沿用同号和相同内容。考试、练习以库中证据为准，补测不改变教学位置。

## 实答

网页客观练习用 import_question_set 导入含 answer、tags 和 exam.unit 的试卷，发送返回的 url。用户在网页交卷后用 get_learning_inbox 查成绩，不重复记录。仅聊天中完成的普通教学练习在用户提交后逐题 record_practice，传 unit、topic、response 原文、submitted=true、requestId 和 question，已有题库题可用 paperId 与 questionId 替代 question。例题、未答、只看解析、考试草稿不记实答，不推断掌握。按需用 list_topic_questions(unit, topic) 查题目定位，最多返回前 50 条。普通题库用 exam.unit 或 chapter.id 关联本章，用 tags 标知识点。

题目沿用 QuestionSet v1。例如 {"id":"a1","type":"single","prompt":"1+1 等于几？","points":2,"answer":"B","options":[{"id":"A","text":"1"},{"id":"B","text":"2"}],"tags":["加法"]}。大题可用 short、calculation、proof、programming、composite。按课程证据检查题面、难度、分值、解法与选项，题面不得含解析。answer 仅供导入，发题时去掉答案和评分标准。

## 一句话开考

用户说「开始本章大测」时直接执行以下流程。若课程和章节已明确，无需另开聊天、复制 JSON、再次确认开考或询问百分制。

1. 核实当前章、范围和约定，先 list_pending_exams(unit)。有对应卷就给原 url，多个候选时核对目标。原聊天文字草稿仍回原聊天。查章记录排除旧版未结卷。只有明确重测才用新 requestId 和 retest=true。
2. 调 generate_chapter_exam，传 unit、requestId，可带 title、minutes、topics 和 totalPoints。默认 10 选择加 5 大题，长期调整先合并保存 overrides.chapterExam 的 choiceCount、applicationCount。无指定总分沿用题分。topics 只用于限定必考标签。按本章资料和考法提供完整 questions。先核对 teaching 的适用范围及语言。指定题干或选项语言的题型必须提供符合要求的题，不直接沿用语言未经核对的旧题。
3. needs_questions 表示还未发卷。依据 missing 和课程资料补齐带 tags 的题，连同已提供的题一起重试。资料不足时说明具体缺项。核对返回的 count、points、status，发出可点击的 url，已交卷时给结果入口。服务重启后重新查询链接。开考后不提示答案，用户确认整卷提交才可批改。
4. 用户选文字时，尚未开始网页作答的章测用 get_exam_paper(examId) 一次发全卷。按返回题号在原聊天收集草稿，明确交卷后用 submit_text_exam，传 examId、requestId、confirmed=true 和 answers，例如 {"q1":{"selected":["B"]},"q11":{"text":"推导","parts":{"a":"第一问"}}}。未答留空。网页有草稿必须回网页交卷。提交后本地自动判客观卷，混合卷待合并。用 get_learning_inbox 查结果，补测不改主线。
5. 无本地工具时沿用原文字流程并说明未入库。服务中断且可能已有卷时先恢复核实，避免重复出卷。
