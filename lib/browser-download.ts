"use client";

let lastStampKey = "";
let lastStampSeq = 0;

export function sanitizeFilename(raw: string, fallback = "download"): string {
  const cleaned = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return cleaned || fallback;
}

export function buildTimestampedFilename(baseName: string, ext: string, now = new Date()): string {
  const safeBase = sanitizeFilename(baseName, "export");
  const cleanExt = sanitizeFilename(ext.replace(/^\.+/, ""), "txt");
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const key = `${safeBase}|${stamp}|${cleanExt}`;
  if (key === lastStampKey) {
    lastStampSeq += 1;
  } else {
    lastStampKey = key;
    lastStampSeq = 1;
  }
  const dupSuffix = lastStampSeq > 1 ? `-${lastStampSeq}` : "";
  return `${safeBase}-${stamp}${dupSuffix}.${cleanExt}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const safeName = sanitizeFilename(filename, "download");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return safeName;
}

export function triggerTextDownload(text: string, mime: string, filename: string): string {
  const blob = new Blob([text], { type: mime });
  return triggerBlobDownload(blob, filename);
}
