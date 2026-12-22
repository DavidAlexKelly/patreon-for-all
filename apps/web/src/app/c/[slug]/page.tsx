import type { Metadata } from "next";
import { seed } from "@/lib/seed";
import { CreatorView } from "./view";

type Props = { params: Promise<{ slug: string }> };
export const generateStaticParams = () => seed.creators.map((c) => ({ slug: c.slug }));
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const c = seed.creators.find((x) => x.slug === slug);
  return c ? { title: c.name, description: c.tagline, openGraph: { title: c.name, description: c.tagline, type: "profile" } } : { title: "Creator" };
}
export default async function Page({ params }: Props) { return <CreatorView slug={(await params).slug} />; }
