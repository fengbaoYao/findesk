"use client";

import "@aora-bot/react/styles.css";
import { CharacterMark, LocaleProvider } from "@aora-bot/react";
import {
  haloBackground,
  type CastId,
  type CharacterState,
  type ColorId,
  type FaceStyle,
  type NoseId,
  type ShapeId,
  type StyleId,
  type StyleVariant,
} from "@aora-bot/engine";
import { useEffect, useState, type ReactNode } from "react";

export function AoraLocaleWrap({ children }: { children: ReactNode }) {
  return <LocaleProvider locale="zh-CN">{children}</LocaleProvider>;
}

export function AgentAoraAvatar({
  preset,
  shape = "mochi",
  color = "blue",
  face = "cute",
  nose,
  style = "vector",
  variant = "soft",
  state = "idle",
  size = 42,
  halo = false,
  accent,
  seed = "findesk-agent",
  followPointer = false,
  antics = false,
  entryEffects = true,
  className,
}: {
  preset?: CastId | string | null;
  shape?: ShapeId | string;
  color?: ColorId | string;
  face?: FaceStyle | string;
  nose?: NoseId | string | null;
  style?: StyleId | string;
  variant?: StyleVariant | string;
  state?: CharacterState;
  size?: number;
  halo?: boolean;
  accent?: string;
  seed?: string;
  followPointer?: boolean;
  antics?: boolean;
  entryEffects?: boolean;
  className?: string;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  void accent;

  return (
    <span
      className={className}
      aria-hidden="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        minWidth: size,
        borderRadius: halo ? "999px" : undefined,
        background: halo ? haloBackground(color as ColorId) : undefined,
        overflow: "visible",
        position: "relative",
      }}
    >
      {mounted ? (
        <CharacterMark
          preset={(preset || undefined) as CastId | undefined}
          shape={shape as ShapeId}
          color={color as ColorId}
          face={face as FaceStyle}
          nose={(nose ?? undefined) as NoseId | null | undefined}
          styleId={(style || "vector") as StyleId}
          variant={(variant || "soft") as StyleVariant}
          state={state}
          sizePx={halo ? Math.max(20, Math.round(size * 0.9)) : size}
          seed={seed}
          followPointer={followPointer}
          antics={antics}
          entryEffects={entryEffects}
          autoPause
        />
      ) : (
        <span style={{ display: "inline-block", width: size, height: size }} />
      )}
    </span>
  );
}

export function AoraAttribution({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href="https://github.com/sam70361/aora-bot"
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: compact ? 11 : 11.5,
        color: "#64748b",
        textDecoration: "none",
      }}
    >
      <span>Powered by Aora Bot</span>
    </a>
  );
}
