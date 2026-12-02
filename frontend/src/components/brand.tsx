import Image from "next/image";
import { brandName } from "@/lib/brand";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function LogoMark({ className = "h-11 w-[55px]", alt = brandName }: { className?: string; alt?: string }) {
  return (
    <Image
      src="/brand/photon-educare.png"
      alt={alt}
      width={60}
      height={48}
      className={cn("shrink-0 rounded bg-white object-contain", className)}
    />
  );
}

/** `compactOnMobile`: below `sm`, show only the mark (the wordmark stays available to screen readers). */
export function Logo({ href = "/", light, className, suffix, compactOnMobile }: { href?: string; light?: boolean; className?: string; suffix?: string; compactOnMobile?: boolean }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5 rounded-lg", className)}>
      <LogoMark alt="" />
      <span className={cn("whitespace-nowrap text-base font-extrabold tracking-tight", light ? "text-white" : "text-fg", compactOnMobile && "max-sm:sr-only")}>
        {brandName}
      </span>
      {suffix && (
        <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase", light ? "bg-white/15 text-white" : "bg-ink text-white")}>
          {suffix}
        </span>
      )}
      <span className="sr-only"> home</span>
    </Link>
  );
}
