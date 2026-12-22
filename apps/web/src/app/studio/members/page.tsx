import type { Metadata } from "next";
import { Members } from "./view";
export const metadata: Metadata = { title: "Members" };
export default function Page() { return <Members />; }
