import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Footer, Header, MobileNav } from "@/components/chrome";
import { Toaster } from "@/components/ui";
import { site } from "@app/shared/config";
import "./globals.css";

export const metadata: Metadata = { title: { default: site.name, template: `%s | ${site.name}` }, description: site.description };
export const viewport: Viewport = { themeColor: "#ffffff" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="flex flex-col">
        <Header />
        <main id="main" tabIndex={-1} className="flex-1 outline-none">{children}</main>
        <Footer />
        <MobileNav />
        <Toaster />
      </body>
    </html>
  );
}
