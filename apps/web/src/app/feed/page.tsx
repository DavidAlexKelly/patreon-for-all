import type { Metadata } from "next";
import { Feed } from "./view";
export const metadata: Metadata = { title: "Home" };
export default function Page() { return <Feed />; }
