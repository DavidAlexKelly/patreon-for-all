import type { Metadata } from "next";
import { MyCommissions } from "./view";
export const metadata: Metadata = { title: "Commissions" };
export default function Page() { return <MyCommissions />; }
