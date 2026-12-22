import type { Metadata } from "next";
import { publicSlice } from "@/lib/server";
import { Give } from "@/lib/store";
import { PostView } from "./view";

type Props = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  // Locked posts arrive without their text, so nothing paid can end up in a description.
  const p = (await publicSlice(`post/${encodeURIComponent(id)}`))?.posts?.[0];
  return p ? { title: p.title, description: p.excerpt || undefined } : { title: "Post" };
}
export default async function Page({ params }: Props) {
  const { id } = await params, key = `post/${encodeURIComponent(id)}`;
  return <Give of={key} slice={await publicSlice(key)}><PostView id={id} /></Give>;
}
