import type { MetadataRoute } from "next";
import { site } from "@app/shared/config";

export default function manifest(): MetadataRoute.Manifest {
  return { name: site.name, short_name: site.name, description: site.description, start_url: "/feed", display: "standalone", background_color: "#ffffff", theme_color: "#2b3fb8", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }] };
}
