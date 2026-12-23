import type { Metadata } from "next";
import { notFound } from "next/navigation";

const docs: Record<string, { title: string; covers: string[] }> = {
  terms: { title: "Terms", covers: ["Who runs the site and how to contact them", "How memberships renew, and how to cancel", "Cooling-off rights and refunds", "How creators are paid", "How commissions work: holding payments, approval, refunds, and who owns the finished work", "When accounts can be suspended, and how to appeal"] },
  privacy: { title: "Privacy", covers: ["What we collect and why", "Who we share it with, including payment and hosting suppliers", "How long we keep it", "How to download or delete your data"] },
  rules: { title: "Content rules", covers: ["What can't be posted", "Adult content, which isn't allowed at launch", "Using other people's work", "What can and can't be commissioned", "How reports are handled, and how to appeal"] },
};
type Props = { params: Promise<{ doc: string }> };
export const generateStaticParams = () => Object.keys(docs).map((doc) => ({ doc }));
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: docs[(await params).doc]?.title };
}
export default async function Legal({ params }: Props) {
  const d = docs[(await params).doc];
  if (!d) notFound();
  return (
    <div className="wrap max-w-3xl py-12">
      <h1 className="text-5xl">{d.title}</h1>
      <p className="mt-6 rounded-ctl bg-butter p-4"><strong>Not written yet.</strong> A solicitor needs to supply this text before launch. It should cover:</p>
      <ul className="mt-6 list-disc space-y-2 pl-6 text-lg">{d.covers.map((c) => <li key={c}>{c}</li>)}</ul>
    </div>
  );
}
