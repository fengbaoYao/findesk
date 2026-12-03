"use client";

import { useMemo, useState } from "react";
import { IconDownload, IconSparkles } from "./icons";
import t from "./studio.module.css";

export type VisualInfographicData = {
  headline: string;
  kpis?: { label: string; value: string; delta?: string; tone?: "up" | "down" | "neutral"; citation?: number | null }[];
  groups?: {
    title: string;
    unit?: string;
    items: { label: string; value: number; display?: string; citation?: number | null }[];
  }[];
  caveat?: string;
};

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildInfographicSvg(content: VisualInfographicData): string {
  const width = 920;
  const kpis = (content.kpis ?? []).slice(0, 6);
  const groups = (content.groups ?? []).slice(0, 3);
  const kpiRows = Math.ceil(kpis.length / 3);
  const barsHeight = groups.reduce((acc, g) => acc + 54 + g.items.slice(0, 6).length * 36, 0);
  const height = Math.max(360, 140 + kpiRows * 108 + barsHeight + (content.caveat ? 56 : 24));

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Inter, PingFang SC, system-ui, sans-serif">`,
    `<defs>`,
    `<linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#1e293b"/></linearGradient>`,
    `<linearGradient id="barPos" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#10b981"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>`,
    `<linearGradient id="barNeg" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#f97316"/><stop offset="100%" stop-color="#ef4444"/></linearGradient>`,
    `</defs>`,
    `<rect width="${width}" height="${height}" rx="22" fill="url(#bgGrad)"/>`,
    `<rect x="28" y="26" width="126" height="24" rx="12" fill="#10b981" fill-opacity="0.16" stroke="#34d399" stroke-opacity="0.35"/>`,
    `<text x="91" y="42" text-anchor="middle" font-size="11" font-weight="700" fill="#6ee7b7">FINDESK VISUAL BRIEF</text>`,
    `<text x="28" y="84" font-size="24" font-weight="700" fill="#f8fafc">${escapeXml(content.headline.slice(0, 38))}</text>`,
  ];

  let y = 116;
  if (kpis.length > 0) {
    const colW = (width - 56 - 24) / 3;
    kpis.forEach((kpi, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = 28 + col * (colW + 12);
      const cy = y + row * 102;
      const toneColor = kpi.tone === "up" ? "#34d399" : kpi.tone === "down" ? "#fb7185" : "#94a3b8";
      parts.push(`<rect x="${x}" y="${cy}" width="${colW}" height="88" rx="14" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.12"/>`);
      parts.push(`<text x="${x + 16}" y="${cy + 26}" font-size="12" fill="#cbd5e1">${escapeXml(kpi.label.slice(0, 18))}</text>`);
      parts.push(`<text x="${x + 16}" y="${cy + 56}" font-size="22" font-weight="700" fill="#ffffff">${escapeXml(kpi.value.slice(0, 18))}</text>`);
      if (kpi.delta) {
        parts.push(`<text x="${x + 16}" y="${cy + 76}" font-size="11.5" font-weight="600" fill="${toneColor}">${escapeXml(kpi.delta.slice(0, 20))}</text>`);
      }
    });
    y += kpiRows * 102 + 12;
  }

  groups.forEach((group) => {
    parts.push(`<text x="28" y="${y + 18}" font-size="14" font-weight="700" fill="#e2e8f0">${escapeXml(group.title.slice(0, 36))}${group.unit ? ` (${escapeXml(group.unit)})` : ""}</text>`);
    y += 34;
    const maxAbs = Math.max(...group.items.map((it) => Math.abs(it.value)), 1);
    group.items.slice(0, 6).forEach((item) => {
      const barMaxW = 480;
      const barW = Math.max(16, Math.min(barMaxW, (Math.abs(item.value) / maxAbs) * barMaxW));
      const fill = item.value < 0 ? "url(#barNeg)" : "url(#barPos)";
      parts.push(`<text x="28" y="${y + 18}" font-size="12.5" fill="#cbd5e1">${escapeXml(item.label.slice(0, 20))}</text>`);
      parts.push(`<rect x="240" y="${y + 4}" width="${barMaxW}" height="18" rx="9" fill="#ffffff" fill-opacity="0.06"/>`);
      parts.push(`<rect x="240" y="${y + 4}" width="${barW.toFixed(1)}" height="18" rx="9" fill="${fill}"/>`);
      parts.push(`<text x="740" y="${y + 18}" font-size="12.5" font-weight="700" fill="#f8fafc">${escapeXml((item.display ?? String(item.value)).slice(0, 18))}</text>`);
      y += 34;
    });
    y += 12;
  });

  if (content.caveat) {
    parts.push(`<text x="28" y="${height - 22}" font-size="11.5" fill="#94a3b8">口径说明：${escapeXml(content.caveat.slice(0, 88))}</text>`);
  }
  parts.push(`</svg>`);
  return parts.join("");
}

export function VisualInfographicPoster({ content }: { content: VisualInfographicData }) {
  const [nlmLoading, setNlmLoading] = useState(false);
  const [nlmImageUrl, setNlmImageUrl] = useState<string | null>(null);
  const [nlmNotice, setNlmNotice] = useState<string>("");

  const svgMarkup = useMemo(() => buildInfographicSvg(content), [content]);

  function downloadSvg() {
    const url = URL.createObjectURL(new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "findesk-visual-infographic.svg";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadPng() {
    const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width * 2;
      canvas.height = img.height * 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = "findesk-visual-infographic.png";
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
        }, "image/png");
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  async function handleNotebookLmGenerate() {
    if (nlmLoading) return;
    setNlmLoading(true);
    setNlmNotice("");
    try {
      const summaryText = [
        `标题：${content.headline}`,
        ...(content.kpis ?? []).map((k) => `- ${k.label}: ${k.value} ${k.delta ?? ""}`),
        ...(content.groups ?? []).flatMap((g) => [
          `分组：${g.title} (${g.unit ?? ""})`,
          ...g.items.map((it) => `  * ${it.label}: ${it.display ?? it.value}`),
        ]),
        content.caveat ? `口径：${content.caveat}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const res = await fetch("/api/notebooklm/infographic/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: content.headline,
          content: summaryText,
          instructions: "生成中文金融投研高清视觉信息图海报，突出关键对比指标与风险口径。",
          orientation: "landscape",
          detail: "standard",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        mode?: string;
        image_url?: string;
        message?: string;
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(data.detail || `生成失败 (${res.status})`);
      }
      if (data.mode === "notebooklm_png" && data.image_url) {
        setNlmImageUrl(data.image_url);
        setNlmNotice("已通过 Google NotebookLM 生成高清视觉信息图 PNG。");
      } else {
        setNlmNotice(data.message || "已启用内置高清矢量海报渲染。");
      }
    } catch (err) {
      setNlmNotice(err instanceof Error ? err.message : "NotebookLM 生成暂不可用");
    } finally {
      setNlmLoading(false);
    }
  }

  return (
    <div className={t.visualPosterBox}>
      <div className={t.visualPosterHead}>
        <span className={t.sectionMicro} style={{ marginBottom: 0 }}>视觉信息图海报</span>
        <div className={t.detailActions}>
          <button type="button" className={t.outlineBtn} onClick={downloadPng}>
            <IconDownload size={12} /> 导出 PNG 海报
          </button>
          <button type="button" className={t.ghostBtn} onClick={downloadSvg}>
            SVG
          </button>
          <button type="button" className={t.outlineBtn} disabled={nlmLoading} onClick={handleNotebookLmGenerate}>
            <IconSparkles size={12} /> {nlmLoading ? "NotebookLM 绘图中…" : "NotebookLM 原生视觉图"}
          </button>
        </div>
      </div>

      {nlmNotice && <p className={t.notice}>{nlmNotice}</p>}

      {nlmImageUrl ? (
        <div className={t.visualPosterImgWrap}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={nlmImageUrl} alt={content.headline} className={t.visualPosterImg} />
          <a href={nlmImageUrl} download className={t.outlineBtn} style={{ width: "fit-content", textDecoration: "none" }}>
            <IconDownload size={12} /> 下载 NotebookLM 原图
          </a>
        </div>
      ) : (
        <div
          className={t.visualPosterSvgWrap}
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
      )}
    </div>
  );
}
