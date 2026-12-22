import type { Metadata } from "next";
import { seed } from "@/lib/seed";
import { PostView } from "./view";

type Props = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const p = seed.posts.find((x) => x.id === id && x.status === "published");
  // Never put paid content in a page's description.
  return p ? { title: p.title, description: p.access.type === "public" ? p.excerpt : undefined } : { title: "Post" };
}
export default async function Page({ params }: Props) { return <PostView id={(await params).id} />; }
