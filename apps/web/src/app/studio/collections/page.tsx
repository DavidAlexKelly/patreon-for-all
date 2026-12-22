import type { Metadata } from "next";
import { Collections } from "./view";
export const metadata: Metadata = { title: "Collections" };
export default function Page() { return <Collections />; }
