import type { Metadata } from "next";
import { PublicNotebook } from "./public-notebook";

export const metadata: Metadata = { title: "FinDesk · 研究笔记本" };

export default async function PublicNotebookPage({ searchParams }: {
  searchParams: Promise<{ demo?: string | string[] }>;
}) {
  const demo = (await searchParams).demo === "1";
  return <PublicNotebook key={demo ? "demo" : "live"} demo={demo} />;
}
