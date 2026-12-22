import type { Metadata } from "next";
import { EditPage } from "./view";
export const metadata: Metadata = { title: "Edit page" };
export default function Page() { return <EditPage />; }
