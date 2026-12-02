import type { Metadata } from "next";
import { brandName } from "./brand";

export function publicMetadata(path: string, title: string, description: string): Metadata {
  return {
    title: path === "/" ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: brandName,
      url: path,
      title: path === "/" ? title : `${title} · ${brandName}`,
      description,
      images: [{ url: "/brand/photon-educare.png", alt: brandName }],
    },
  };
}
