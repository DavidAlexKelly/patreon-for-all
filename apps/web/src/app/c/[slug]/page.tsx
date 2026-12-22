import type { Metadata } from "next";
import { publicSlice } from "@/lib/server";
import { Give } from "@/lib/store";
import { CreatorView } from "./view";

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const c = (await publicSlice(`creator/${encodeURIComponent(slug)}`))?.creators?.[0];
  return c ? { title: c.name, description: c.tagline, openGraph: { title: c.name, description: c.tagline, type: "profile" } } : { title: "Creator" };
}
export default async function Page({ params }: Props) {
  const { slug } = await params, key = `creator/${encodeURIComponent(slug)}`;
  return <Give of={key} slice={await publicSlice(key)}><CreatorView slug={slug} /></Give>;
}
