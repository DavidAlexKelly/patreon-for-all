import type { Metadata } from "next";
import { Notifications } from "./view";
export const metadata: Metadata = { title: "Notifications" };
export default function Page() { return <Notifications />; }
