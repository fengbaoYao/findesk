import type { Metadata } from "next";
import { PortfolioWorkspace } from "@/components/portfolio/portfolio-workspace";

export const metadata: Metadata = {
  title: "FinDesk · 我的自选与持仓",
  description: "管理个人自选股池与持仓成本明细，并实时同步至 Chat-Bot、K 线看板、定时盯盘与深度研报",
};

export default function PortfolioPage() {
  return <PortfolioWorkspace />;
}
