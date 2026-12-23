import type { Metadata } from "next";
import { StudioCommissions } from "./view";
export const metadata: Metadata = { title: "Commissions" };
export default function Page() { return <StudioCommissions />; }
