import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GlassPreview } from "./preview-client";
export const metadata: Metadata = { title: "Glass surfaces — design preview", robots: { index:false, follow:false } };
export default function GlassPreviewPage(){
  if(process.env.PLAYZA_QA_WEB!=="true")return notFound();
  return <GlassPreview />;
}
