import type { Metadata } from "next";
import { Explore } from "./view";
export const metadata: Metadata = { title: "Explore creators" };
export default function Page() { return <Explore />; }
