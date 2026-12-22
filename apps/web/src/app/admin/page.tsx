import type { Metadata } from "next";
import { Admin } from "./view";
export const metadata: Metadata = { title: "Staff area" };
export default function Page() { return <Admin />; }
