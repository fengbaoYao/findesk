import type { Metadata } from "next";
import { ReportGuideDemo } from "@/components/guide/report-guide-demo";

export const metadata: Metadata = {
  title: "FinDesk｜200 页研报解析、定向问答与 Deep Research 引导",
  description: "交互式体验拖拽上传 200 页研报生成来源导读、勾选指定来源定向问答，以及 Google Deep Research 使用指南。",
};

export default function GuidePage() {
  return <ReportGuideDemo />;
}
