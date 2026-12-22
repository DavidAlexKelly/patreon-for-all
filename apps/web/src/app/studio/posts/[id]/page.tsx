import type { Metadata } from "next";
import { EditPost } from "./view";
export const metadata: Metadata = { title: "Edit post" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <EditPost id={(await params).id} />; }
