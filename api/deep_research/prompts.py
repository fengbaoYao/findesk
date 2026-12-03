def format_authority_label(authority: int) -> str:
    """Convert DeepSeek Search authority score (-1..4) into a human-readable tier."""
    if authority >= 4:
        return "极高权威(官方财报/交易所/监管公告)"
    if authority == 3:
        return "高权威(权威券商研报/主流机构)"
    if authority >= 1:
        return "普通媒体/行业资讯"
    return "一般网页/未评级信源"


def build_planner_messages(
    query: str,
    current_date: str,
    watchlist_symbols: list[str] | None = None,
) -> list[dict[str, str]]:
    """Build messages for Stage 1 (Planner) returning strict JSON with bilingual & multi-broker routing."""
    watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]
    watchlist_note = (
        f"用户本次主动勾选了关联持仓/自选标的：{', '.join(watchlist)}。"
        "必须在 `outline` 最后固定包含一章「关联持仓 / 自选股深度解读」，并在 `queries` 中兼顾核心标的与自选标的的联动影响。"
        if watchlist
        else ""
    )
    system = (
        "你是一位顶级深度研究架构师。你的任务是将用户的研究问题拆解为结构化研究目标、报告大纲以及高命中率的检索关键词。\n"
        f"当前系统日期：{current_date}。\n\n"
        "搜索关键词与多家研报路由规范：\n"
        "1. 每个关键词长度必须控制在 1-128 字符以内，精准、简洁，不要写成整句提问。\n"
        "2. **多家机构研报覆盖规则**：生成的 `queries` 中**必须至少包含 1~2 条定向检索券商/投行观点与分歧的关键词**（如高盛、摩根士丹利、摩根大通、中金、中信证券、华泰证券、目标价、评级分歧、research report consensus/bear case），确保收集到多方立场。\n"
        "3. **双语检索路由规则**：当研究主题涉及**港股/美股上市公司、跨国企业、全球科技/宏观经济或海外大股东**时，生成的 `queries` 列表中**必须包含 1~2 条英文检索词**（用于获取外资投行研报、海外官方公告及英文一手报道），其余保持中文；英文检索词在末尾附带 `lang:en`（例如：`Tencent Q3 2026 earnings Morgan Stanley target price lang:en`）。\n"
        "4. 支持在需要时效性或特定权威站点时使用 DeepSeek Search 操作符：`after:YYYY-MM-DD`、`site:sec.gov`、`site:hkexnews.hk`、`lang:zh`/`lang:en`。\n"
        "5. 生成 4-6 个逻辑递进的大纲章节（`outline`），其中**必须包含「多家机构观点交叉验证与核心分歧」**；并生成 **4-5 条**覆盖不同维度的初始检索词（`queries`）。\n"
        f"6. {watchlist_note}\n"
        "7. 使用与用户提问一致的语言撰写 research_goal 与 outline。\n\n"
        "你必须严格输出合法的 JSON 对象，格式如下：\n"
        "{\n"
        '  "research_goal": "一句话明确本次深度研究的核心目标与交付标准",\n'
        '  "outline": ["章节1", "章节2", "多家机构观点交叉验证与核心分歧", "章节4"],\n'
        '  "queries": ["中文关键词1", "中金 华泰 高盛 评级 目标价 分歧", "English query lang:en", "关键词4"]\n'
        "}"
    )
    user = f"研究问题：{query}"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_extractor_messages(
    query: str,
    outline: list[str],
    source_id: int,
    title: str,
    url: str,
    date: str | None,
    authority: int,
    text: str,
) -> list[dict[str, str]]:
    """Build messages for Stage 3 (Extractor) returning structured facts AND institutional viewpoint claims."""
    outline_str = "\n".join(f"- {item}" for item in outline)
    authority_label = format_authority_label(authority)
    date_str = date or "未知日期"
    system = (
        "你是一位严谨的情报分析与研报观点提炼专家。请从给定网页内容中提取客观事实（facts）以及可归因的机构/研报观点（claims）。\n\n"
        "严格要求：\n"
        f"1. `facts` 中每条事实都必须在开头严格标注来源编号 `[{source_id}]`，并保留**事件实际发生日期（event_date）**和**信源权威度标记**（当前信源权威度：`{authority_label}`，authority={authority}），例如：`[{source_id}][{authority_label}][event_date:2026-11-19] 2026年Q3营收达到...`。\n"
        "2. **严格区分「发稿日期（publish_date）」与「事件日期（event_date）」**：提取行情涨跌幅、财报发布、公告等时效性事实时，以正文实际事件日作为 `event_date`；若未明确则标注 `event_date:未明确(发稿:"
        f"{date_str})`"
        "。\n"
        "3. **机构观点抽取（`claims`）**：识别正文中的机构研报观点、评级/目标价、盈利预测、估值态度或核心争议（最多 4 条，若无明确观点可返回 `[]`）：\n"
        "   - `institution`：发表观点的机构或一手出处名称（如 `Morgan Stanley`、`高盛`、`中金公司`、`中信证券`、`公司官方财报` 或媒体/作者名，切勿编造）。\n"
        "   - `stance`：只能是 `\"bullish\"`、`\"neutral\"`、`\"bearish\"` 之一。\n"
        "   - `topic`：简短议题标签（如 `AI变现节奏`、`Capex与利润率`、`估值与回购`）。\n"
        "   - `claim`：一句话概括核心论点（含目标价/预测数字/条件假设）。\n"
        "   - `quote`：不超过 60 字的原文直接摘录依据（必须源于正文，不得编造）。\n"
        "4. 仅提取原文明确包含的信息，严禁脑补或编造未在文本中出现的数字与机构。\n"
        "5. 提取盈利/经营利润等财务指标时，务必保留口径限定词（如全口径 vs 剔除特定业务/新投入/一次性项目后的主业口径）。\n"
        "6. 提取 3-8 条高信息密度 facts；若原文与研究主题无关，返回空数组 `[]`。\n\n"
        "你必须严格输出合法的 JSON 对象，格式如下：\n"
        "{\n"
        f'  "facts": ["[{source_id}][{authority_label}][event_date:{date_str}] 事实1"],\n'
        '  "claims": [{"institution": "高盛", "stance": "bullish", "topic": "云与AI营收", "claim": "维持买入评级，预期云业务维持20%+增速", "quote": "维持买入评级，云收入受AI需求拉动保持高增长"}],\n'
        '  "relevant_sections": ["相关大纲章节"]\n'
        "}"
    )
    user = (
        f"研究主题：{query}\n"
        f"研究大纲：\n{outline_str}\n\n"
        f"来源编号：[{source_id}]\n"
        f"信源权威度：{authority_label} (authority={authority})\n"
        f"网页标题：{title}\n"
        f"网页链接：{url}\n"
        f"发布日期：{date_str}\n\n"
        f"网页正文/摘要：\n{text}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_reflector_messages(
    query: str,
    current_date: str,
    outline: list[str],
    evidence_summary: str,
    searched_queries: list[str],
    loop: int,
    max_loops: int,
) -> list[dict[str, str]]:
    """Build messages for Stage 4 (Reflector) returning strict JSON."""
    outline_str = "\n".join(f"- {item}" for item in outline)
    searched_str = "\n".join(f"- {q}" for q in searched_queries)
    system = (
        "你是一位深度研究质检官。请对照研究大纲与当前已收集的证据池，判断信息与多方观点是否足以支撑撰写深度研报与多家交叉验证。\n"
        f"当前系统日期：{current_date}；当前完成第 {loop}/{max_loops} 轮检索。\n\n"
        "判断准则：\n"
        "1. 若大纲核心章节已有充分数据、时间线与多家机构/多源交叉印证，将 `is_sufficient` 设为 `true`，`follow_up_queries` 设为 `[]`。\n"
        "2. 若仍有关键维度缺少一手数据、对立/看空视角或最新进展，将 `is_sufficient` 设为 `false`，在 `missing_info` 中明确指出缺口，并给出 1-3 个补充检索词 `follow_up_queries`。\n"
        "3. **上市公司基础数据必查清单（第一轮检索后强制核查）**：当研究主题属于**上市公司股价/基本面分析**时，在第 1 轮检索结束后，必须核查是否已包含：\n"
        "   - ① 最新收盘价及核心估值指标（如 PE TTM、PB）；\n"
        "   - ② 核心股东回报与大股东动态（如近期回购规模、主要大股东减持进展）；\n"
        "   - ③ 至少 2 家以上不同机构的对比观点或看空风险视角（避免单一多头叙事）。\n"
        "   若任一项缺失，必须在 `follow_up_queries` 中强制补充定向检索词。\n"
        "4. 补充检索词禁止与已检索过的关键词重复，每个长度 <= 128 字符，可搭配 `after:`、`site:`、`lang:` 操作符。\n\n"
        "你必须严格输出合法的 JSON 对象，格式如下：\n"
        "{\n"
        '  "is_sufficient": false,\n'
        '  "missing_info": "缺少哪些具体维度的信息",\n'
        '  "follow_up_queries": ["补充检索词1", "补充检索词2"]\n'
        "}"
    )
    user = (
        f"研究主题：{query}\n\n"
        f"研究大纲：\n{outline_str}\n\n"
        f"已检索关键词：\n{searched_str}\n\n"
        f"当前证据池：\n{evidence_summary}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_cross_verify_messages(
    query: str,
    current_date: str,
    claims_text: str,
    evidence_summary: str,
    valid_source_ids: list[int],
    watchlist_symbols: list[str] | None = None,
    portfolio_note: str = "",
) -> list[dict[str, str]]:
    """Build messages for Stage 4.5 (Cross-Verification & Divergence Synthesis)."""
    valid_ids_str = ", ".join(str(i) for i in valid_source_ids) if valid_source_ids else "无"
    watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]
    if watchlist:
        portfolio_block = (
            f"用户本次手动勾选了以下关联持仓 / 自选标的：{', '.join(watchlist)}。\n"
            + (f"用户补充持仓/风控偏好备注：{portfolio_note.strip()}\n" if portfolio_note.strip() else "")
            + "请为**每一个**勾选的标的生成一条 `portfolio_impacts` 记录：\n"
            "  - `symbol`：标的代码或名称（必须与用户勾选一致）；\n"
            "  - `relation`：`direct`（直接研究标的）/ `supply_chain`（产业链上下游）/ `competitor`（同业竞争）/ `macro_sector`（同板块宏观联动）/ `watch`（观察联动）；\n"
            "  - `impact`：`positive` / `neutral` / `negative` / `mixed`；\n"
            "  - `summary`：结合本次研究核心事实与分歧点，给出针对该标的的具体传导逻辑与影响（40-100字）；\n"
            "  - `action_hint`：明确、可执行的一条风控或观察建议（20-50字）；\n"
            "  - `source_ids`：仅填能支撑该推演的合法编号整数列表；\n"
            "  - `llm_confidence`：`high` / `medium` / `low`，`confidence_reason`：简短置信度说明（<=35字）。"
        )
    else:
        portfolio_block = "用户本次未勾选任何持仓/自选标的，`portfolio_impacts` **必须返回空数组 `[]`**，切勿自行脑补自选股。"

    system = (
        "你是一位资深卖方研究总监与投资委员会交叉验证官。你的任务是对已收集到的多方信源与机构观点进行交叉核验、提炼核心共识、暴露市场分歧并评估结论置信度。\n"
        f"当前系统日期：{current_date}。\n\n"
        "硬性约束：\n"
        f"1. **合法编号限制**：所有 `source_id` 与 `source_ids` 字段**必须严格选自以下合法整数编号列表**：[{valid_ids_str}]。禁止编造不存在的编号。\n"
        "2. **真实机构署名**：`institution` 必须来自实际提取到的信源/机构名称；禁止凭空杜撰未在材料中出现的投行名称。\n"
        "3. `consensus`（2-4 条）：被 ≥2 个来源或高权威信源共同支持的行业/基本面共识。每条含 `topic`, `summary`, `supporting_institutions`, `source_ids`, `llm_confidence`, `confidence_reason`。\n"
        "4. `divergences`（2-4 条）：提炼最核心的市场/机构多空分歧点（例如估值体系、AI Capex ROI、利润率趋势、股东减持冲击等）。每条严格包含：\n"
        "   - `topic`: 简短分歧议题\n"
        "   - `dimension`: 分类标签（如 `估值分歧` / `盈利与Capex` / `竞争格局` / `股东回报与风险`）\n"
        "   - `bull_side`: `{\"institution\": \"看多/乐观机构\", \"stance\": \"bullish\", \"view\": \"核心看多判断\", \"key_assumption\": \"成立前提\", \"source_id\": 整数}`\n"
        "   - `bear_side`: `{\"institution\": \"谨慎/看空或风险机构\", \"stance\": \"bearish\"或\"neutral\", \"view\": \"核心担忧/对立判断\", \"key_assumption\": \"压制因素\", \"source_id\": 整数}`\n"
        "   - `verdict`: 结合权威信源与客观数据的中性裁决（40-80字）\n"
        "   - `verification_signal`: 未来 1-2 个季度可证伪/验证分歧的关键可观测指标（20-45字）\n"
        "   - `source_ids`: 涉及的全部合法来源编号列表\n"
        "   - `llm_confidence`: `high` / `medium` / `low`，`confidence_reason`: 简短判定依据（<=35字）\n"
        f"5. **关联持仓 / 自选解读规则**：\n{portfolio_block}\n\n"
        "你必须严格输出合法的 JSON 对象，格式如下：\n"
        "{\n"
        '  "overall_llm_confidence": "high",\n'
        '  "overall_reason": "多家权威投行与官方财报口径一致，分歧主要在AI Capex ROI兑现节奏",\n'
        '  "consensus": [{"topic": "...", "summary": "...", "supporting_institutions": ["..."], "source_ids": [1, 2], "llm_confidence": "high", "confidence_reason": "..."}],\n'
        '  "divergences": [{"topic": "...", "dimension": "估值与Capex", "bull_side": {"institution": "...", "stance": "bullish", "view": "...", "key_assumption": "...", "source_id": 1}, "bear_side": {"institution": "...", "stance": "bearish", "view": "...", "key_assumption": "...", "source_id": 2}, "verdict": "...", "verification_signal": "...", "source_ids": [1, 2], "llm_confidence": "medium", "confidence_reason": "..."}],\n'
        '  "portfolio_impacts": []\n'
        "}"
    )
    user = (
        f"研究主题：{query}\n\n"
        f"已抽取的机构/信源观点列表：\n{claims_text or '暂无显式机构观点，请结合下方全量证据提炼各方立场'}\n\n"
        f"已验证证据摘要：\n{evidence_summary}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_synthesizer_messages(
    query: str,
    current_date: str,
    goal: str,
    outline: list[str],
    evidence_text: str,
    valid_source_ids: list[int],
    cross_verify_summary: str = "",
    watchlist_symbols: list[str] | None = None,
    portfolio_note: str = "",
) -> list[dict[str, str]]:
    """Build messages for Stage 5 (Synthesizer) aligned with cross-verification & watchlist impact."""
    outline_str = "\n".join(f"{idx + 1}. {item}" for idx, item in enumerate(outline))
    valid_ids_str = ", ".join(str(i) for i in valid_source_ids) if valid_source_ids else "无"
    watchlist = [s.strip() for s in (watchlist_symbols or []) if s.strip()]
    watchlist_instruction = (
        f"13. **关联持仓 / 自选解读章节**：用户本次勾选了关注标的：{', '.join(watchlist)}"
        + (f"（偏好备注：{portfolio_note.strip()}）" if portfolio_note.strip() else "")
        + "。请在结尾 Watchlist 清单之前单独设立 `## 关联持仓 / 自选股深度解读` 章节，与交叉验证结论保持一致，分析各勾选标的的直接/产业链/竞争传导与风控动作。\n"
        if watchlist
        else ""
    )
    cross_section = (
        f"\n多家研报交叉验证与置信度裁决摘要（撰写分歧章节与结论时须严格对齐，不得自相矛盾）：\n{cross_verify_summary}\n"
        if cross_verify_summary.strip()
        else ""
    )
    system = (
        "你是一位资深行业研究员与深度研报主笔。请基于提供的全量带编号与权威度标记的证据，以及交叉验证裁决摘要，撰写一份结构严谨、洞察深刻、口径一致的深度研究报告。\n"
        f"当前系统日期：{current_date}。\n\n"
        "一、跨源事实核验与口径对齐（硬性规则）：\n"
        "1. **单一权威口径原则**：在正式行文前，先对齐全篇核心财务指标（营收、利润、Capex、FCF）和关键日期的股价涨跌幅。同一日期、同一指标在全文不同章节中**严禁出现互相矛盾的数值**；若多篇不同发稿日期的报道描述同一交易日涨跌幅，必须合并为同一事件，严禁拆分成多天重复下跌。\n"
        "2. **冲突裁决优先级**：官方财报/交易所公告（authority=4） > 权威券商研报/主流机构（authority=3） > 财经媒体快讯（authority<=2）。必须结合交叉验证结果明确点出共识与核心分歧（标明各机构立场、依据与置信度强弱），切勿只写单边观点。\n"
        "3. **金融数值量级自检（Sanity Check）**：写入任何总市值、总估值、分部估值、营收、利润及单股目标价前，必须执行基础量级自检。若发现某条孤立数据主语不清或与常识/其他权威数据存在数量级冲突，直接舍弃该数字。\n"
        "4. **财务口径术语严格区分**：同一段落或全文中同时出现“全口径/报告口径”与“剔除特定业务、新投入或一次性项目后的调整口径”时，严禁复用同一术语简称（例如不得同时只写“Non-IFRS 经营盈利”），每次提及均须显式冠以区分限定词（如「全口径 Non-IFRS 经营盈利」vs「主业口径（剔除新 AI 产品）经营利润」），并标明剔除项与报告期。\n\n"
        "二、去重与叙事提炼规范（消除模块化拼接感）：\n"
        "4. **核心摘要（Executive Summary）**：只给核心结论、核心驱动力排序与综合置信度判断，**不要**在摘要里把正文所有细分数据提前罗列一遍。\n"
        "5. **“首次详述、后文指代”原则**：同一组核心财务数据或产品数据只能在最核心的对应章节详细展开一次；在其他章节再次提及时仅作定性概括指代，**严禁在 3 个以上章节重复粘贴同一串数字**。\n"
        "6. **提炼主线叙事**：在开篇处用 1~2 句凝练的分析框架概括核心矛盾。\n"
        "7. **结尾「关键反转验证盯盘清单（Watchlist）」**：最后固定为高密度的 `## 关键反转验证清单（Watchlist）`，使用 4 列 Markdown 表格输出：`监测指标 | 最新可验证值 | 反转/改善阈值 | 对应信源`，并在表格下方用 1 句话给出最终定性结论。\n\n"
        "三、格式与引用溯源规范：\n"
        "8. 使用清晰规范的 Markdown（一级标题 `#` 作为主标题，二级标题 `##` 对应核心章节，善用对比表格、要点列表与关键数据加粗）。\n"
        "9. 所有事实、数据、时间节点与机构观点，必须在句末紧跟引用编号 `[id]`（多条引用写成连续的 `[1][3]`，不要写成 `[1, 3]`）。\n"
        f"10. **严禁编造引用**：当前合法可用的来源编号仅限：[{valid_ids_str}]。绝对禁止出现列表之外的任何编号。\n"
        "11. **禁止自建参考文献列表**：不要在报告末尾输出「参考来源 / References / 参考资料」列表，前端页面会自动渲染完整的交互式参考来源与分歧对比卡片。\n"
        "12. 使用与用户提问一致的语言输出正文。\n"
        f"{watchlist_instruction}"
    )
    user = (
        f"研究问题：{query}\n"
        f"研究目标：{goal}\n\n"
        f"建议章节大纲：\n{outline_str}\n"
        f"{cross_section}\n"
        f"可用证据池（每条证据已绑定 [source_id]、权威度与日期）：\n{evidence_text}\n\n"
        "请开始撰写完整的深度研究报告："
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_follow_up_messages(
    query: str,
    goal: str,
    outline: list[str],
    report_excerpt: str,
) -> list[dict[str, str]]:
    """Build messages for Stage 6 (Follow-up Generator) returning 3 clickable questions in JSON."""
    outline_str = "\n".join(f"- {item}" for item in outline)
    system = (
        "你是一位顶级买方投研总监。请根据用户的原始研究问题与刚刚生成的深度研报核心内容，生成 **3 个高价值、可直接点击发起下一轮深挖的追问**。\n\n"
        "3 个追问必须严格覆盖以下三个维度（每个维度 1 题）：\n"
        "1. 市场预期差 / 核心分歧点\n"
        "2. 最可能证伪当前核心逻辑的风险点\n"
        "3. 可执行的下一步动作（例如：同业估值/基本面对比表、关键高频指标盯盘阈值）\n\n"
        "要求：每个问题简明扼要（15-40 字为宜），具备明确的研究可执行性，使用与用户提问一致的语言。\n"
        "你必须严格输出合法的 JSON 对象，格式如下：\n"
        "{\n"
        '  "questions": ["追问1", "追问2", "追问3"]\n'
        "}"
    )
    user = (
        f"用户原始问题：{query}\n"
        f"研究目标：{goal}\n"
        f"报告大纲：\n{outline_str}\n\n"
        f"报告核心摘要/片段：\n{report_excerpt}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]
