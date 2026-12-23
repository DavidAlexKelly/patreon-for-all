import type { Metadata } from "next";
import { OrderView } from "./view";
export const metadata: Metadata = { title: "Commission", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <OrderView id={(await params).id} />; }
