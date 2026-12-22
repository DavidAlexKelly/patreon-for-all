import type { Metadata } from "next";
import { BillView } from "./view";
export const metadata: Metadata = { title: "Bill" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <BillView id={(await params).id} />; }
