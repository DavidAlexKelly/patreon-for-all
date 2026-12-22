import type { Metadata } from "next";
import { Memberships } from "./view";
export const metadata: Metadata = { title: "Memberships" };
export default function Page() { return <Memberships />; }
