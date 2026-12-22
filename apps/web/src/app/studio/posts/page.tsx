import type { Metadata } from "next";
import { Library } from "./view";
export const metadata: Metadata = { title: "Posts" };
export default function Page() { return <Library />; }
