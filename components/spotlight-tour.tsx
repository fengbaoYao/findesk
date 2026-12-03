"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import s from "./spotlight-tour.module.css";

export type SpotlightPlacement = "right" | "left" | "top" | "bottom";
export type SpotlightTone = "indigo" | "emerald" | "amber";

export type SpotlightStep = {
  id: string;
  selector: string;
  preferredPlacement: SpotlightPlacement;
  padding?: number;
  badgeLabel: string;
  title: string;
  body: string;
};

type RectBox = { x: number; y: number; w: number; h: number };

type PopoverLayout = {
  left: number;
  top: number;
  width: number;
  placement: SpotlightPlacement | "center";
  arrowOffset: number;
};

function findVisibleTarget(selector: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const nodes = document.querySelectorAll<HTMLElement>(selector);
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

function computeAnchoredPopover(
  hole: RectBox | null,
  preferred: SpotlightPlacement,
  cardWidth: number,
  cardHeight: number,
): PopoverLayout {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const margin = 12;
  const gap = 14;
  const width = Math.min(cardWidth, vw - margin * 2);

  if (!hole) {
    return {
      left: Math.round((vw - width) / 2),
      top: Math.round((vh - cardHeight) / 2),
      width,
      placement: "center",
      arrowOffset: 0,
    };
  }

  const fits: Record<SpotlightPlacement, boolean> = {
    right: hole.x + hole.w + gap + width <= vw - margin,
    left: hole.x - gap - width >= margin,
    top: hole.y - gap - cardHeight >= margin,
    bottom: hole.y + hole.h + gap + cardHeight <= vh - margin,
  };

  const opposite: Record<SpotlightPlacement, SpotlightPlacement> = {
    right: "left",
    left: "right",
    top: "bottom",
    bottom: "top",
  };

  const candidates: SpotlightPlacement[] = [preferred, opposite[preferred], "bottom", "top", "right", "left"];
  const chosen: SpotlightPlacement = candidates.find((p) => fits[p]) ?? preferred;

  const targetCx = hole.x + hole.w / 2;
  const targetCy = hole.y + hole.h / 2;

  let left = margin;
  let top = margin;

  if (chosen === "right") {
    left = clamp(hole.x + hole.w + gap, margin, vw - width - margin);
    const idealTop = hole.h > 260 ? hole.y + 24 : targetCy - cardHeight / 2;
    top = clamp(idealTop, margin, vh - cardHeight - margin);
    const anchorY = hole.h > 260 ? Math.min(targetCy, hole.y + 110) : targetCy;
    return {
      left: Math.round(left),
      top: Math.round(top),
      width,
      placement: chosen,
      arrowOffset: Math.round(clamp(anchorY - top - 7, 20, Math.max(20, cardHeight - 32))),
    };
  }

  if (chosen === "left") {
    left = clamp(hole.x - gap - width, margin, vw - width - margin);
    const idealTop = hole.h > 260 ? hole.y + 24 : targetCy - cardHeight / 2;
    top = clamp(idealTop, margin, vh - cardHeight - margin);
    return {
      left: Math.round(left),
      top: Math.round(top),
      width,
      placement: chosen,
      arrowOffset: Math.round(clamp(targetCy - top - 7, 20, Math.max(20, cardHeight - 32))),
    };
  }

  if (chosen === "top") {
    left = clamp(targetCx - width / 2, margin, vw - width - margin);
    top = clamp(hole.y - gap - cardHeight, margin, vh - cardHeight - margin);
    return {
      left: Math.round(left),
      top: Math.round(top),
      width,
      placement: chosen,
      arrowOffset: Math.round(clamp(targetCx - left - 7, 20, Math.max(20, width - 32))),
    };
  }

  left = clamp(targetCx - width / 2, margin, vw - width - margin);
  top = clamp(hole.y + hole.h + gap, margin, vh - cardHeight - margin);
  return {
    left: Math.round(left),
    top: Math.round(top),
    width,
    placement: "bottom",
    arrowOffset: Math.round(clamp(targetCx - left - 7, 20, Math.max(20, width - 32))),
  };
}

export function SpotlightTour({
  steps,
  storageKey,
  tone = "indigo",
  ariaLabel,
  finishLabel = "开始体验",
  ready = true,
  forceOpen,
  minDesktopWidth,
  onClose,
}: {
  steps: SpotlightStep[];
  storageKey: string;
  tone?: SpotlightTone;
  ariaLabel: string;
  finishLabel?: string;
  ready?: boolean;
  forceOpen?: boolean;
  minDesktopWidth?: number;
  onClose?: () => void;
}) {
  const maskId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const autoCheckedKeyRef = useRef<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [activeSteps, setActiveSteps] = useState<SpotlightStep[]>(steps);
  const [step, setStep] = useState(0);
  const [hole, setHole] = useState<RectBox | null>(null);
  const [cardHeight, setCardHeight] = useState(210);

  const resolveSteps = useCallback(() => {
    const matched = steps.filter((st) => findVisibleTarget(st.selector) !== null);
    return matched.length > 0 ? matched : steps;
  }, [steps]);

  useEffect(() => {
    if (forceOpen) {
      setActiveSteps(resolveSteps());
      setStep(0);
      setVisible(true);
      return;
    }
    if (!ready) return;
    if (autoCheckedKeyRef.current === storageKey) return;
    if (minDesktopWidth && typeof window !== "undefined" && window.innerWidth < minDesktopWidth) {
      return;
    }
    autoCheckedKeyRef.current = storageKey;
    try {
      const seen = localStorage.getItem(storageKey);
      if (!seen) {
        setActiveSteps(resolveSteps());
        setStep(0);
        setVisible(true);
      }
    } catch {
      /* ignore */
    }
  }, [forceOpen, ready, storageKey, minDesktopWidth, resolveSteps]);

  const finish = useCallback(() => {
    setVisible(false);
    try {
      localStorage.setItem(storageKey, "done");
    } catch {
      /* ignore */
    }
    onClose?.();
  }, [onClose, storageKey]);

  const totalSteps = activeSteps.length;
  const current = activeSteps[step] ?? activeSteps[0];

  useEffect(() => {
    if (!visible || !current) return;
    const el = findVisibleTarget(current.selector);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 72 || r.bottom > window.innerHeight - 24) {
      el.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "center", inline: "nearest" });
    }
  }, [visible, step, current]);

  const measureTarget = useCallback(() => {
    if (!visible || !current) return;
    const el = findVisibleTarget(current.selector);
    if (!el) {
      setHole(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = current.padding ?? 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const x = Math.max(4, r.left - pad);
    const y = Math.max(4, r.top - pad);
    const w = Math.min(vw - x - 4, r.width + pad * 2);
    const h = Math.min(vh - y - 4, r.height + pad * 2);
    setHole({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }, [visible, current]);

  useLayoutEffect(() => {
    if (!visible || !current) return;
    const updateAll = () => {
      measureTarget();
      if (cardRef.current) {
        const nextH = cardRef.current.offsetHeight;
        if (nextH > 0) setCardHeight(nextH);
      }
    };

    const raf = window.requestAnimationFrame(updateAll);
    const settleA = window.setTimeout(updateAll, 150);
    const settleB = window.setTimeout(updateAll, 450);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateAll);
      const targetEl = findVisibleTarget(current.selector);
      if (targetEl) ro.observe(targetEl);
      if (cardRef.current) ro.observe(cardRef.current);
    }

    window.addEventListener("resize", updateAll);
    window.addEventListener("scroll", updateAll, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleA);
      window.clearTimeout(settleB);
      ro?.disconnect();
      window.removeEventListener("resize", updateAll);
      window.removeEventListener("scroll", updateAll, true);
    };
  }, [visible, step, current, measureTarget]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
      if (e.key === "ArrowRight") {
        if (step < totalSteps - 1) setStep((v) => v + 1);
        else finish();
      }
      if (e.key === "ArrowLeft" && step > 0) {
        setStep((v) => v - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, step, totalSteps, finish]);

  if (!visible || !current) return null;

  const isLast = step === totalSteps - 1;
  const layout = computeAnchoredPopover(hole, current.preferredPlacement, 356, cardHeight);

  const arrowStyle: CSSProperties =
    layout.placement === "right" || layout.placement === "left"
      ? { top: layout.arrowOffset }
      : layout.placement === "top" || layout.placement === "bottom"
        ? { left: layout.arrowOffset }
        : {};

  return (
    <div
      className={s.tourRoot}
      data-tone={tone}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <svg className={s.tourBackdropSvg} aria-hidden="true">
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {hole && (
              <rect
                x={hole.x}
                y={hole.y}
                width={hole.w}
                height={hole.h}
                rx={14}
                ry={14}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.56)"
          mask={`url(#${maskId})`}
        />
      </svg>

      {hole && (
        <div
          className={s.tourRing}
          aria-hidden="true"
          style={{
            left: hole.x,
            top: hole.y,
            width: hole.w,
            height: hole.h,
          }}
        />
      )}

      <div
        ref={cardRef}
        className={s.tourCard}
        style={{
          left: layout.left,
          top: layout.top,
          width: layout.width,
        }}
      >
        {layout.placement !== "center" && (
          <span
            className={s.tourArrow}
            data-side={layout.placement}
            style={arrowStyle}
            aria-hidden="true"
          />
        )}

        <div className={s.tourHeadRow}>
          <span className={s.tourBadge}>{`第 ${step + 1} / ${totalSteps} 步 · ${current.badgeLabel}`}</span>
          <button type="button" className={s.tourSkipBtn} onClick={finish}>
            跳过引导
          </button>
        </div>

        <h3 className={s.tourTitle}>{current.title}</h3>
        <p className={s.tourBody}>{current.body}</p>

        <div className={s.tourFoot}>
          <div className={s.tourDots} aria-hidden="true">
            {activeSteps.map((st, idx) => (
              <span key={st.id} className={s.tourDot} data-active={idx === step ? "true" : undefined} />
            ))}
          </div>
          <div className={s.tourActions}>
            {step > 0 && (
              <button
                type="button"
                className={s.tourSecondaryBtn}
                onClick={() => setStep((v) => Math.max(0, v - 1))}
              >
                上一步
              </button>
            )}
            <button
              type="button"
              className={s.tourPrimaryBtn}
              onClick={() => (isLast ? finish() : setStep((v) => v + 1))}
            >
              {isLast ? finishLabel : "下一步"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
