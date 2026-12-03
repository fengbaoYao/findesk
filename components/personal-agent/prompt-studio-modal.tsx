"use client";

import { AppearanceProvider, CharacterMark, CharacterSelector, LocaleProvider } from "@aora-bot/react";
import {
  SHAPE_IDS,
  castMember,
  getSwatchHex,
  type CastId,
  type CharacterPreset,
  type CharacterState,
  type ColorId,
  type FaceStyle,
  type NoseId,
  type ShapeId,
  type StyleId,
  type StyleVariant,
} from "@aora-bot/engine";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgentAoraAvatar } from "@/components/aora/agent-aora-avatar";
import {
  AORA_ALL_CAST,
  AORA_FEATURED_CAST_IDS,
  AORA_STYLE_OPTIONS,
  AORA_VARIANT_OPTIONS,
  defaultVariantForStyle,
  getRolePreset,
} from "@/lib/aora/personas";
import {
  addMarketClosure,
  deleteMarketClosure,
  getPromptDefaults,
  listMarketClosures,
  previewBotPrompt,
  previewDigest,
  sendDigestNow,
  testBotNotification,
  updateBot,
  type BotProfile,
  type BotPromptConfig,
  type BotPromptPreview,
  type DigestPreview,
  type MarketClosure,
  type PromptDefaults,
} from "@/lib/financial-bot/client";
import type { AvatarConfig } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

type ModalTab = "identity" | "prompt" | "delivery";

const FALLBACK_CONFIG: BotPromptConfig = {
  role: "",
  markets: ["us", "hk", "cn"],
  output_style: "standard",
  capabilities: { web: true, filings: true, market: true, news: true, portfolio: true, watchlist: true },
  memory_enabled: true,
  routines_enabled: true,
  proactive_enabled: true,
};

const CAPABILITIES: Array<{ key: keyof BotPromptConfig["capabilities"]; title: string; desc: string }> = [
  { key: "web", title: "联网深度检索", desc: "搜索公开网页与官方来源，补充最新动态。" },
  { key: "filings", title: "财报与公告", desc: "查询 SEC 申报、A股/港股公告与财务报表。" },
  { key: "market", title: "行情与市场热点", desc: "读取股价趋势、估值分位与热点板块。" },
  { key: "news", title: "个股与全局资讯", desc: "追踪公司新闻及宏观市场快讯。" },
  { key: "portfolio", title: "只读持仓分析", desc: "结合工作区持仓做结构与风险评估。" },
  { key: "watchlist", title: "自选股读写", desc: "支持增删自选股（修改前仍需用户确认）。" },
];

function mergeConfig(base: BotPromptConfig, incoming?: BotPromptConfig | null): BotPromptConfig {
  if (!incoming) return { ...base, capabilities: { ...base.capabilities } };
  return {
    role: incoming.role ?? base.role,
    markets: incoming.markets?.length ? incoming.markets : base.markets,
    output_style: incoming.output_style ?? base.output_style,
    capabilities: { ...base.capabilities, ...(incoming.capabilities ?? {}) },
    memory_enabled: incoming.memory_enabled ?? base.memory_enabled,
    routines_enabled: incoming.routines_enabled ?? base.routines_enabled,
    proactive_enabled: incoming.proactive_enabled ?? base.proactive_enabled,
  };
}

export function PromptStudioModal({
  bot,
  onClose,
  onSaved,
  onNotice,
  onError,
}: {
  bot: BotProfile;
  onClose: () => void;
  onSaved: (bot: BotProfile) => void | Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const preset = getRolePreset(bot.role_preset);
  const [tab, setTab] = useState<ModalTab>("identity");
  const [defaults, setDefaults] = useState<PromptDefaults | null>(null);
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig>(() => ({
    preset: bot.avatar_config?.preset ?? (bot.avatar_config?.shape ? null : preset.avatar.preset),
    shape: bot.avatar_config?.shape || preset.avatar.shape,
    color: bot.avatar_config?.color || preset.avatar.color,
    face: bot.avatar_config?.face || preset.avatar.face,
    nose: bot.avatar_config?.nose ?? preset.avatar.nose ?? null,
    style: bot.avatar_config?.style || preset.avatar.style || "vector",
    variant: bot.avatar_config?.variant || preset.avatar.variant || "soft",
  }));
  const [previewState, setPreviewState] = useState<CharacterState>("idle");
  const [showAllCast, setShowAllCast] = useState(false);
  const [description, setDescription] = useState(bot.description || preset.description);
  const [instructions, setInstructions] = useState(
    bot.instructions || bot.prompt_config?.role || preset.instructions,
  );
  const [promptTemplate, setPromptTemplate] = useState(bot.prompt_template || "");
  const [promptConfig, setPromptConfig] = useState<BotPromptConfig>(() =>
    mergeConfig(FALLBACK_CONFIG, bot.prompt_config),
  );
  const [threshold, setThreshold] = useState(bot.approval_threshold ?? 4);
  const [marketHoursOnly, setMarketHoursOnly] = useState(bot.market_hours_only !== false);
  const [maxAlertsPerDay, setMaxAlertsPerDay] = useState(bot.max_alerts_per_day ?? 20);
  const [quietStart, setQuietStart] = useState((bot.quiet_hours_start || "").slice(0, 5));
  const [quietEnd, setQuietEnd] = useState((bot.quiet_hours_end || "").slice(0, 5));
  const [webhookUrl, setWebhookUrl] = useState("");
  const [notificationEmail, setNotificationEmail] = useState(bot.notification_email || "");
  const [reportStyle, setReportStyle] = useState<"brief" | "standard">(
    bot.report_style === "standard" ? "standard" : "brief",
  );
  const [digestMode, setDigestMode] = useState<"immediate" | "daily" | "twice_daily">(
    bot.digest_mode === "twice_daily" ? "twice_daily" : bot.digest_mode === "daily" ? "daily" : "immediate",
  );
  const [morningDigestHour, setMorningDigestHour] = useState((bot.morning_digest_hour || "08:30").slice(0, 5));
  const [digestHour, setDigestHour] = useState((bot.digest_hour || "18:00").slice(0, 5));

  const [preview, setPreview] = useState<BotPromptPreview | null>(null);
  const [previewQuery, setPreviewQuery] = useState("分析腾讯最新财报并在沙箱绘制走势图");
  const [digest, setDigest] = useState<DigestPreview | null>(null);
  const [closures, setClosures] = useState<MarketClosure[]>([]);
  const [closureMarket, setClosureMarket] = useState<"us" | "hk" | "cn">("hk");
  const [closureDate, setClosureDate] = useState("");
  const [closureReason, setClosureReason] = useState("");

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const templateRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let alive = true;
    getPromptDefaults()
      .then((d) => {
        if (!alive) return;
        setDefaults(d);
        setPromptTemplate((cur) => cur || d.template);
        setPromptConfig((cur) => mergeConfig(d.config, cur));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (tab !== "delivery") return;
    let alive = true;
    listMarketClosures()
      .then((res) => {
        if (alive) setClosures(res.closures);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== "prompt") return;
    const timer = window.setTimeout(() => {
      previewBotPrompt({
        botId: bot.id,
        name: bot.name,
        description: description.trim(),
        instructions: instructions.trim(),
        promptTemplate: promptTemplate || undefined,
        promptConfig: { ...promptConfig, role: instructions.trim() },
        query: previewQuery,
      })
        .then(setPreview)
        .catch(() => {});
    }, 240);
    return () => window.clearTimeout(timer);
  }, [tab, bot.id, bot.name, description, instructions, promptTemplate, promptConfig, previewQuery]);

  const effectivePreviewText = useMemo(
    () => preview?.rendered || "正在生成角色内置 Prompt 预览…",
    [preview],
  );

  const selectedAccent = useMemo(() => {
    const member = avatarConfig.preset ? castMember(avatarConfig.preset) : undefined;
    if (member?.accent && avatarConfig.color !== "cream") return member.accent;
    return getSwatchHex(avatarConfig.color as ColorId) || preset.accent;
  }, [avatarConfig.color, avatarConfig.preset, preset.accent]);

  const visibleCast = useMemo(() => {
    if (showAllCast) return AORA_ALL_CAST;
    const byId = new Map(AORA_ALL_CAST.map((m) => [m.id, m]));
    const featured = AORA_FEATURED_CAST_IDS.map((id) => byId.get(id)).filter((m): m is CharacterPreset => Boolean(m));
    if (avatarConfig.preset && !AORA_FEATURED_CAST_IDS.includes(avatarConfig.preset as CastId)) {
      const currentMember = byId.get(avatarConfig.preset as CastId);
      if (currentMember) return [currentMember, ...featured];
    }
    return featured;
  }, [showAllCast, avatarConfig.preset]);

  const activeVariantList = useMemo(
    () => AORA_VARIANT_OPTIONS[avatarConfig.style || "vector"] ?? AORA_VARIANT_OPTIONS.vector,
    [avatarConfig.style],
  );

  function applyCastMember(member: CharacterPreset) {
    setAvatarConfig((cur) => ({
      ...cur,
      preset: member.id,
      shape: member.shape,
      color: member.color,
      face: member.face ?? "cute",
      nose: member.nose ?? null,
    }));
  }

  function resetRoleDefaults() {
    setAvatarConfig({
      preset: preset.avatar.preset,
      shape: preset.avatar.shape,
      color: preset.avatar.color,
      face: preset.avatar.face,
      nose: preset.avatar.nose ?? null,
      style: preset.avatar.style,
      variant: preset.avatar.variant,
    });
    setDescription(preset.description);
    setInstructions(preset.instructions);
    setPromptConfig((cur) => ({
      ...cur,
      role: preset.instructions,
      output_style: preset.outputStyle,
      capabilities: { ...preset.capabilities },
    }));
    onNotice(`已恢复「${preset.name}」默认形象与工作描述`);
  }

  function insertVar(key: string) {
    const token = `{{${key}}}`;
    const el = templateRef.current;
    if (!el) {
      setPromptTemplate((cur) => `${cur}${token}`);
      return;
    }
    const start = el.selectionStart ?? promptTemplate.length;
    const end = el.selectionEnd ?? start;
    const next = `${promptTemplate.slice(0, start)}${token}${promptTemplate.slice(end)}`;
    setPromptTemplate(next);
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    const cleanDesc = description.trim();
    const cleanInstr = instructions.trim() || preset.instructions;
    const payload = {
      description: cleanDesc,
      instructions: cleanInstr,
      approvalThreshold: threshold,
      ...(promptTemplate ? { promptTemplate } : {}),
      promptConfig: { ...promptConfig, role: cleanInstr },
      rolePreset: bot.role_preset || preset.id,
      avatarConfig,
      marketHoursOnly,
      maxAlertsPerDay,
      quietHoursStart: quietStart,
      quietHoursEnd: quietEnd,
      notificationEmail,
      reportStyle,
      digestMode,
      digestHour,
      morningDigestHour,
      ...(webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : {}),
    };
    try {
      const res = await updateBot(bot.id, payload);
      await onSaved(res.bot);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleTestPush() {
    if (testing) return;
    setTesting(true);
    try {
      const res = await testBotNotification(bot.id);
      onNotice(
        res.configured
          ? `测试推送已执行：Webhook=${res.webhook ? "成功" : "未发送"}，Email=${res.email ? "成功" : "未发送"}`
          : "当前助手尚未保存 Webhook 或邮箱，请先填写并保存后再测试。",
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  }

  async function handleSendDigest() {
    try {
      const res = await sendDigestNow(bot.id);
      setDigest(res.digest);
      onNotice("早/晚报测试发送已完成");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleAddClosure() {
    if (!closureDate) return;
    try {
      await addMarketClosure({ market: closureMarket, date: closureDate, reason: closureReason });
      const res = await listMarketClosures();
      setClosures(res.closures);
      setClosureDate("");
      setClosureReason("");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className={s.modalOverlay} role="dialog" aria-modal="true" aria-label={`定制角色 · ${bot.name}`}>
      <div className={s.modalCard}>
        <div className={s.modalHead}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <AgentAoraAvatar
              preset={avatarConfig.preset}
              shape={avatarConfig.shape}
              color={avatarConfig.color}
              face={avatarConfig.face}
              nose={avatarConfig.nose}
              style={avatarConfig.style}
              variant={avatarConfig.variant}
              state="happy"
              halo
              size={40}
              seed={bot.id}
            />
            <div>
              <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>定制角色 · {bot.name}</span>
                <span
                  className={s.roleBadgeChip}
                  style={{ color: preset.accent, background: preset.softBg, borderColor: preset.borderGlow }}
                >
                  {preset.tagline}
                </span>
              </h2>
            </div>
          </div>
          <button type="button" className={s.ghostBtn} onClick={onClose}>关闭</button>
        </div>

        <div className={s.modalTabs}>
          <button type="button" className={s.smallBtn} data-active={tab === "identity" ? "true" : undefined} onClick={() => setTab("identity")}>
            形象与工作描述
          </button>
          <button type="button" className={s.smallBtn} data-active={tab === "prompt" ? "true" : undefined} onClick={() => setTab("prompt")}>
            内置 Prompt 预览
          </button>
          <button type="button" className={s.smallBtn} data-active={tab === "delivery" ? "true" : undefined} onClick={() => setTab("delivery")}>
            能力与推送配置
          </button>
        </div>

        <div className={s.modalBody}>
          {tab === "identity" && (
            <>
              <div className={s.formCard}>
                <div className={s.botHeaderRow}>
                  <span className={s.sectionLabel}>工作内容描述（将自动融入该角色的内置 Prompt）</span>
                  <button type="button" className={s.smallBtn} onClick={resetRoleDefaults}>
                    恢复默认描述与形象
                  </button>
                </div>
                <textarea
                  id="ps-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="描述希望这位角色重点承担的工作内容、分析关注点与交付风格…"
                  style={{ padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border-strong)", background: "#fff", resize: "vertical" }}
                />
                <div className={s.formRow}>
                  <div className={s.field}>
                    <label htmlFor="ps-style">默认回答篇幅</label>
                    <select
                      id="ps-style"
                      value={promptConfig.output_style}
                      onChange={(e) =>
                        setPromptConfig((cur) => ({ ...cur, output_style: e.target.value as BotPromptConfig["output_style"] }))
                      }
                    >
                      <option value="standard">标准研究报告（结论 + 证据 + 缺口）</option>
                      <option value="concise">简明快评（要点优先）</option>
                      <option value="detailed">详尽深度报告</option>
                    </select>
                  </div>
                  <div className={s.field}>
                    <label htmlFor="ps-role">细化行为指令（内置系统提示词）</label>
                    <textarea
                      id="ps-role"
                      rows={2}
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <LocaleProvider locale="zh-CN">
                <AppearanceProvider
                  styleId={(avatarConfig.style || "vector") as StyleId}
                  variant={(avatarConfig.variant || "soft") as StyleVariant}
                >
                  <div className={s.formCard}>
                    <div className={s.botHeaderRow}>
                      <span className={s.sectionLabel}>角色专属形象定制（共 71 款外观）</span>
                    </div>

                    <div className={s.aoraStageCard}>
                      <AgentAoraAvatar
                        preset={avatarConfig.preset}
                        shape={avatarConfig.shape}
                        color={avatarConfig.color}
                        face={avatarConfig.face}
                        nose={avatarConfig.nose}
                        style={avatarConfig.style}
                        variant={avatarConfig.variant}
                        state={previewState}
                        halo
                        size={84}
                        seed={bot.id}
                        followPointer
                        antics
                      />
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 13.5, color: selectedAccent }}>
                            {avatarConfig.preset
                              ? `${castMember(avatarConfig.preset)?.name.zh || avatarConfig.preset} (${castMember(avatarConfig.preset)?.name.en || avatarConfig.preset})`
                              : `自定义造型 · ${avatarConfig.shape}`}
                          </strong>
                          <span className={s.badge}>
                            {AORA_STYLE_OPTIONS.find((x) => x.id === (avatarConfig.style || "vector"))?.label} ·{" "}
                            {activeVariantList.find((x) => x.id === (avatarConfig.variant || "soft"))?.label || avatarConfig.variant}
                          </span>
                        </div>
                        <div className={s.filterPills} aria-label="动作状态实时预览">
                          {(
                            [
                              { id: "idle", label: "待命" },
                              { id: "thinking", label: "思考" },
                              { id: "working", label: "沙箱执行" },
                              { id: "waiting", label: "等待确认" },
                              { id: "happy", label: "完成庆祝" },
                            ] as Array<{ id: CharacterState; label: string }>
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              className={s.smallBtn}
                              data-active={previewState === st.id ? "true" : undefined}
                              onClick={() => setPreviewState(st.id)}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className={s.botHeaderRow} style={{ marginBottom: 6 }}>
                        <span className={s.sectionLabel}>
                          可选角色外观阵容（{showAllCast ? `全部 ${AORA_ALL_CAST.length}` : `精选 ${AORA_FEATURED_CAST_IDS.length} / 71`}）
                        </span>
                        <button
                          type="button"
                          className={s.smallBtn}
                          onClick={() => setShowAllCast((v) => !v)}
                        >
                          {showAllCast ? "收起为精选 18 个" : `展开全部 ${AORA_ALL_CAST.length} 款形象`}
                        </button>
                      </div>
                      <div className={s.aoraCastGrid} role="listbox" aria-label="角色外观列表">
                        {visibleCast.map((member) => {
                          const isSelected = avatarConfig.preset === member.id;
                          return (
                            <button
                              key={member.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={s.aoraCastBtn}
                              data-active={isSelected ? "true" : undefined}
                              title={`${member.name.zh} (${member.name.en}) — ${member.desc.zh}`}
                              onClick={() => applyCastMember(member)}
                            >
                              <CharacterMark
                                preset={member.id}
                                shape={member.shape}
                                color={member.color}
                                face={member.face}
                                nose={member.nose}
                                styleId={(avatarConfig.style || "vector") as StyleId}
                                variant={(avatarConfig.variant || "soft") as StyleVariant}
                                sizePx={36}
                                seed={`cast-${member.id}`}
                                autoPause
                              />
                              <span className={s.aoraCastName}>{member.name.zh}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className={s.aoraStyleBar}>
                      <div>
                        <div className={s.sectionLabel} style={{ marginBottom: 5 }}>画风系列</div>
                        <div className={s.filterPills}>
                          {AORA_STYLE_OPTIONS.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              className={s.smallBtn}
                              data-active={(avatarConfig.style || "vector") === st.id ? "true" : undefined}
                              onClick={() =>
                                setAvatarConfig((cur) => ({
                                  ...cur,
                                  style: st.id,
                                  variant: defaultVariantForStyle(st.id),
                                }))
                              }
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className={s.sectionLabel} style={{ marginBottom: 5 }}>材质质感</div>
                        <div className={s.filterPills}>
                          {activeVariantList.map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              className={s.smallBtn}
                              data-active={(avatarConfig.variant || "soft") === v.id ? "true" : undefined}
                              onClick={() =>
                                setAvatarConfig((cur) => ({
                                  ...cur,
                                  variant: v.id,
                                }))
                              }
                            >
                              {v.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <details className={s.aoraPickerDetails}>
                      <summary>细调造型、配色与表情（{SHAPE_IDS.length} 种造型微调）</summary>
                      <div className={s.aoraPickerBox}>
                        <CharacterSelector
                          layout="grid"
                          shape={avatarConfig.shape as ShapeId}
                          color={avatarConfig.color as ColorId}
                          face={avatarConfig.face as FaceStyle}
                          nose={(avatarConfig.nose ?? undefined) as NoseId | null | undefined}
                          sizePx={34}
                          onSelectShape={(shape) =>
                            setAvatarConfig((cur) => ({ ...cur, preset: null, shape }))
                          }
                          onSelectColor={(color) =>
                            setAvatarConfig((cur) => ({ ...cur, preset: null, color }))
                          }
                          onSelectFace={(face) =>
                            setAvatarConfig((cur) => ({ ...cur, preset: null, face }))
                          }
                          onSelectNose={(nose) =>
                            setAvatarConfig((cur) => ({ ...cur, preset: null, nose }))
                          }
                        />
                      </div>
                    </details>
                  </div>
                </AppearanceProvider>
              </LocaleProvider>
            </>
          )}

          {tab === "prompt" && (
            <>
              <div className={s.field}>
                <label htmlFor="ps-tpl">内置系统提示词模板（已自动注入上述工作描述、专长规则与长期记忆）</label>
                <div className={s.filterPills} style={{ marginBottom: 6 }}>
                  {(defaults?.known_variables ?? ["bot_name", "bot_role", "markets", "capabilities"]).map((v) => (
                    <button key={v} type="button" className={s.smallBtn} onClick={() => insertVar(v)}>
                      +{`{{${v}}}`}
                    </button>
                  ))}
                </div>
                <textarea
                  id="ps-tpl"
                  ref={templateRef}
                  rows={5}
                  value={promptTemplate}
                  onChange={(e) => setPromptTemplate(e.target.value)}
                />
              </div>

              <div className={s.field}>
                <label htmlFor="ps-pq">模拟提问实时预览效果</label>
                <input id="ps-pq" value={previewQuery} onChange={(e) => setPreviewQuery(e.target.value)} />
              </div>
              <pre className={s.promptPreview}>{effectivePreviewText}</pre>
            </>
          )}

          {tab === "delivery" && (
            <>
              <div>
                <div className={s.sectionLabel} style={{ marginBottom: 8 }}>可调用研究工具（6 大能力模块）</div>
                <div className={s.capGrid}>
                  {CAPABILITIES.map((c) => (
                    <label key={c.key} className={s.capCard}>
                      <input
                        type="checkbox"
                        checked={Boolean(promptConfig.capabilities[c.key])}
                        onChange={(e) =>
                          setPromptConfig((cur) => ({
                            ...cur,
                            capabilities: { ...cur.capabilities, [c.key]: e.target.checked },
                          }))
                        }
                      />
                      <div>
                        <strong style={{ display: "block", fontSize: 13 }}>{c.title}</strong>
                        <span style={{ fontSize: 11.5, color: "var(--subtle)" }}>{c.desc}</span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className={s.formRow}>
                <label className={s.capCard}>
                  <input
                    type="checkbox"
                    checked={promptConfig.memory_enabled}
                    onChange={(e) => setPromptConfig((cur) => ({ ...cur, memory_enabled: e.target.checked }))}
                  />
                  <div>
                    <strong>启用长期记忆自动召回</strong>
                    <div style={{ fontSize: 11.5, color: "var(--subtle)" }}>沙箱和问答自动注入已确认观点与知识库笔记。</div>
                  </div>
                </label>

                <div className={s.field}>
                  <label htmlFor="ps-thresh">高成本预算确认阈值（Credits）</label>
                  <input
                    id="ps-thresh"
                    type="number"
                    min={1}
                    max={50}
                    value={threshold}
                    onChange={(e) => setThreshold(Math.max(1, Number(e.target.value) || 4))}
                  />
                </div>
              </div>

              <div className={s.formRow}>
                <div className={s.field}>
                  <label htmlFor="ps-dmode">推送汇总节奏</label>
                  <select id="ps-dmode" value={digestMode} onChange={(e) => setDigestMode(e.target.value as typeof digestMode)}>
                    <option value="immediate">实时单条推送（触发即发送）</option>
                    <option value="daily">每日汇总一次（Daily Digest）</option>
                    <option value="twice_daily">每日早/晚报双时段（Twice Daily）</option>
                  </select>
                </div>
                <div className={s.field}>
                  <label htmlFor="ps-rstyle">提醒详略</label>
                  <select id="ps-rstyle" value={reportStyle} onChange={(e) => setReportStyle(e.target.value as typeof reportStyle)}>
                    <option value="brief">简明异动卡片</option>
                    <option value="standard">标准摘要含原因</option>
                  </select>
                </div>
              </div>

              {digestMode !== "immediate" && (
                <div className={s.formRow}>
                  {digestMode === "twice_daily" && (
                    <div className={s.field}>
                      <label htmlFor="ps-mhour">早报发送时间（北京时间）</label>
                      <input id="ps-mhour" type="time" value={morningDigestHour} onChange={(e) => setMorningDigestHour(e.target.value)} />
                    </div>
                  )}
                  <div className={s.field}>
                    <label htmlFor="ps-ehour">{digestMode === "twice_daily" ? "晚报发送时间" : "每日汇总时间"}</label>
                    <input id="ps-ehour" type="time" value={digestHour} onChange={(e) => setDigestHour(e.target.value)} />
                  </div>
                </div>
              )}

              <div className={s.field}>
                <label htmlFor="ps-wh">Webhook URL（支持飞书 / 钉钉 / 企微 / 通用 HTTPS）</label>
                <input
                  id="ps-wh"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={bot.webhook_configured ? "已配置（留空则保留现有 Webhook）" : "https://open.feishu.cn/open-apis/bot/v2/hook/..."}
                />
              </div>

              <div className={s.formRow}>
                <div className={s.field}>
                  <label htmlFor="ps-email">通知邮箱</label>
                  <input id="ps-email" type="email" value={notificationEmail} onChange={(e) => setNotificationEmail(e.target.value)} placeholder="research@example.com" />
                </div>
                <div className={s.field}>
                  <label htmlFor="ps-max">每日最大推送条数</label>
                  <input id="ps-max" type="number" min={1} max={100} value={maxAlertsPerDay} onChange={(e) => setMaxAlertsPerDay(Math.max(1, Number(e.target.value) || 20))} />
                </div>
              </div>

              <div className={s.formRow}>
                <div className={s.field}>
                  <label htmlFor="ps-qs">免打扰开始</label>
                  <input id="ps-qs" type="time" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} />
                </div>
                <div className={s.field}>
                  <label htmlFor="ps-qe">免打扰结束</label>
                  <input id="ps-qe" type="time" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} />
                </div>
              </div>

              <label className={s.capCard}>
                <input type="checkbox" checked={marketHoursOnly} onChange={(e) => setMarketHoursOnly(e.target.checked)} />
                <span>仅在交易时段允许定时派单与推送提醒</span>
              </label>

              <div className={s.itemActions}>
                <button type="button" className={s.smallBtn} onClick={handleTestPush} disabled={testing}>
                  {testing ? "测试中…" : "测试推送通道"}
                </button>
                <button
                  type="button"
                  className={s.smallBtn}
                  onClick={() => previewDigest(bot.id).then((r) => setDigest(r.digest)).catch((e) => onError(String(e)))}
                >
                  预览早/晚报
                </button>
                <button type="button" className={s.smallBtn} onClick={handleSendDigest}>
                  立即推送一次
                </button>
              </div>

              {digest && (
                <div className={s.digestPreviewBox}>
                  <strong>{digest.title}</strong>
                  {"\n"}
                  {digest.body}
                </div>
              )}

              <div className={s.itemCard}>
                <div className={s.itemTitle}>自定义休市日（跳过巡检）</div>
                <div className={s.formRow}>
                  <select value={closureMarket} onChange={(e) => setClosureMarket(e.target.value as "us" | "hk" | "cn")}>
                    <option value="hk">港股 (HK)</option>
                    <option value="cn">A 股 (CN)</option>
                    <option value="us">美股 (US)</option>
                  </select>
                  <input type="date" value={closureDate} onChange={(e) => setClosureDate(e.target.value)} />
                </div>
                <div className={s.itemActions}>
                  <input
                    className={s.searchInput}
                    style={{ flex: 1 }}
                    value={closureReason}
                    onChange={(e) => setClosureReason(e.target.value)}
                    placeholder="休市原因（可选）"
                  />
                  <button type="button" className={s.smallBtn} onClick={handleAddClosure} disabled={!closureDate}>
                    添加休市日
                  </button>
                </div>
                {closures.length > 0 && (
                  <div className={s.filterPills}>
                    {closures.map((c) => (
                      <span key={c.id} className={s.badge}>
                        {c.market.toUpperCase()} {c.closure_date} {c.reason ? `· ${c.reason}` : ""}
                        <button
                          type="button"
                          style={{ border: "none", background: "transparent", marginLeft: 4 }}
                          onClick={() => deleteMarketClosure(c.id).then(() => listMarketClosures().then((r) => setClosures(r.closures)))}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className={s.modalFoot}>
          <span style={{ fontSize: 12, color: "var(--subtle)" }}>
            预置角色不可删除，定制内容将保存并注入实时提示词
          </span>
          <div className={s.railActions}>
            <button type="button" className={s.secondaryBtn} onClick={onClose}>取消</button>
            <button type="button" className={s.primaryBtn} onClick={handleSave} disabled={saving}>
              {saving ? "保存中…" : "保存定制"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
