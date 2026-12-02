import type { MetadataRoute } from "next";
import { company } from "@/lib/brand";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/about", "/contact"].map(path => ({ url: new URL(path, company.website).href }));
}
