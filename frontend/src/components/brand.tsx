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
      {/* The suffix sits under the name: beside it, a narrow sidebar cut it off. */}
      <span className="flex flex-col items-start">
        <span className={cn("whitespace-nowrap text-base leading-tight font-extrabold tracking-tight", light ? "text-white" : "text-fg", compactOnMobile && "max-sm:sr-only")}>
          {brandName}
        </span>
        {suffix && (
          <span className={cn("text-[11px] leading-tight font-bold tracking-wider uppercase", light ? "text-brand-200" : "text-slate-500")}>{suffix}</span>
        )}
      </span>
      <span className="sr-only"> home</span>
    </Link>
  );
}
