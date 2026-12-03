"use client";

import { useMemo } from "react";
import type { CSSProperties } from "react";
import { useLanguage } from "@/components/language-provider";
import { AgentAoraAvatar } from "@/components/aora/agent-aora-avatar";
import {
  ROLE_PRESET_ORDER,
  mapTaskPhaseToAoraState,
  resolveBotAppearance,
  type RoleAnimationStyle,
} from "@/lib/aora/personas";
import type { BotProfile } from "@/lib/financial-bot/client";
import type { TaskStatus } from "@/lib/financial-bot/types";
import s from "./personal-agent.module.css";

export type InspectorTab = "sandbox" | "memory" | "knowledge";

function RoleAnimGlyph({ anim }: { anim: RoleAnimationStyle }) {
  if (anim === "bars") {
    return (
      <span className={s.roleBars} aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    );
  }
  if (anim === "radar") {
    return (
      <span className={s.roleRadar} aria-hidden="true">
        <i />
      </span>
    );
  }
  if (anim === "scan") {
    return <span className={s.roleScanGlyph} aria-hidden="true" />;
  }
  if (anim === "pulse") {
    return (
      <span className={s.rolePulseDots} aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    );
  }
  return <span className={s.roleOrbit} aria-hidden="true" />;
}

export function LeftSidebar({
  bots,
  activeBotId,
  activeLiveState,
  mobileHidden,
  onSelectBot,
  onCustomizeBot,
}: {
  bots: BotProfile[];
  activeBotId: string;
  activeLiveState?: { status: TaskStatus | null; activity?: string | null; query?: string | null } | null;
  mobileHidden: boolean;
  onSelectBot: (botId: string) => void;
  onCustomizeBot: (bot: BotProfile) => void;
}) {
  const { locale } = useLanguage();
  const isEn = locale === "en";
  const rosterBots = useMemo(() => {
    const picked = new Map<string, BotProfile>();
    for (const b of bots) {
      const key = String(b.role_preset || "executor");
      if (!picked.has(key)) picked.set(key, b);
    }
    const ordered: BotProfile[] = [];
    for (const presetId of ROLE_PRESET_ORDER) {
      const item = picked.get(presetId);
      if (item) ordered.push(item);
    }
    return ordered.length > 0 ? ordered : bots.slice(0, 5);
  }, [bots]);

  const workingCount = useMemo(
    () =>
      rosterBots.filter((b) => {
        const isCurrent = b.id === activeBotId;
        const st = isCurrent && activeLiveState?.status ? activeLiveState.status : b.active_task_status;
        return st === "running" || st === "queued";
      }).length,
    [rosterBots, activeBotId, activeLiveState?.status],
  );

  return (
    <aside
      className={s.panelCard}
      data-mobile-hidden={mobileHidden ? "true" : undefined}
      data-agent-tour="roster"
      aria-label="专属预置角色阵容"
    >
      <div className={s.rosterHead}>
        <div>
          <span className={s.sectionLabel}>{isEn ? "Research Team" : "专属投研团队"}</span>
          <div className={s.rosterSubHint}>{isEn ? "5 specialized roles · click to switch" : "预置 5 个角色 · 点卡片切换"}</div>
        </div>
        <span className={s.badge} data-tone={workingCount > 0 ? "indigo" : undefined}>
          {workingCount > 0
            ? isEn
              ? `${workingCount} Running`
              : `${workingCount} 个执行中`
            : isEn
              ? `${rosterBots.length} Roles`
              : `${rosterBots.length} 个角色`}
        </span>
      </div>

      <div className={s.rosterList}>
        {rosterBots.map((b) => {
          const look = resolveBotAppearance(b);
          const selected = b.id === activeBotId;
          const liveOverride = selected ? activeLiveState : null;
          const status = ((liveOverride?.status || b.active_task_status) ?? null) as TaskStatus | null;
          const isWorking = status === "running" || status === "queued";
          const isWaiting = status === "waiting_user";
          const aora = mapTaskPhaseToAoraState({
            status: isWorking || isWaiting ? status : null,
            activity: liveOverride?.activity ?? null,
          });
          const workSummary = (b.description || look.preset.description).trim();
          const activeQuery = (liveOverride?.query || b.active_task_query || "").trim();

          const cardStyle = {
            "--role-accent": look.preset.accent,
            "--role-soft": look.preset.softBg,
            "--role-glow": look.preset.borderGlow,
          } as CSSProperties;

          return (
            <div
              key={b.id}
              className={s.rosterCard}
              style={cardStyle}
              data-selected={selected ? "true" : undefined}
              data-working={isWorking ? "true" : undefined}
              data-waiting={isWaiting ? "true" : undefined}
              data-anim={isWorking ? look.preset.animStyle : undefined}
            >
              <button
                type="button"
                className={s.rosterCardMain}
                aria-pressed={selected}
                onClick={() => onSelectBot(b.id)}
              >
                <div className={s.rosterAvatarWrap}>
                  <AgentAoraAvatar
                    preset={look.castId}
                    shape={look.shape}
                    color={look.color}
                    face={look.face}
                    nose={look.nose}
                    style={look.style}
                    variant={look.variant}
                    state={isWorking || isWaiting ? aora.state : "idle"}
                    size={42}
                    halo
                    seed={b.id}
                    followPointer={selected && !isWorking}
                    entryEffects={false}
                  />
                  {isWorking && <span className={s.rosterLiveDot} aria-hidden="true" />}
                </div>

                <div className={s.rosterCardBody}>
                  <div className={s.rosterNameRow}>
                    <strong className={s.rosterName}>{b.name}</strong>
                    <span className={s.rosterTag} style={{ color: look.preset.accent }}>
                      {look.preset.tagline}
                    </span>
                  </div>

                  {isWorking ? (
                    <div className={s.rosterStatusPill} data-anim={look.preset.animStyle}>
                      <RoleAnimGlyph anim={look.preset.animStyle} />
                      <span>{look.preset.workBadge}</span>
                    </div>
                  ) : isWaiting ? (
                    <div className={s.rosterWaitingPill}>{isEn ? "Awaiting confirmation…" : "等你确认口径…"}</div>
                  ) : null}

                  <p className={s.rosterDesc}>
                    {isWorking && activeQuery ? `${isEn ? "Running: " : "正在处理："}${activeQuery}` : workSummary}
                  </p>
                  {!isWorking && (
                    <span className={s.roleExampleHint}>{look.preset.exampleHint}</span>
                  )}
                </div>
              </button>

              <button
                type="button"
                className={s.rosterEditBtn}
                data-agent-tour={selected ? "customize-role" : undefined}
                aria-label={isEn ? `Customize ${b.name}` : `定制 ${b.name} 的形象与职责`}
                title={isEn ? "Customize avatar & instructions" : "更换形象与编辑工作描述"}
                onClick={(e) => {
                  e.stopPropagation();
                  onCustomizeBot(b);
                }}
              >
                {isEn ? "Edit" : "定制"}
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
