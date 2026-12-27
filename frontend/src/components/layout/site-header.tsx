"use client";
import { integratedIdentity, signOut, useIdentity } from "@/lib/identity-client";
import { institutionEdition } from "@/lib/edition";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ClipboardList,
  CreditCard,
  Building2,
  Crown,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  Package,
  UserRound,
} from "lucide-react";
import { subscriptionLabel } from "@/lib/access";
import { useSession } from "@/lib/hooks";
import { logoutLearner } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Logo } from "../brand";
import { ButtonLink } from "../ui/button";
import { Avatar, Skeleton } from "../ui/feedback";
import { Drawer } from "../ui/modal";
import { Menu, MenuItem } from "../ui/menu";
import { toast } from "../ui/toast";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { CartButton, NotificationBell } from "@/components/bookstore/header-widgets";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/courses", label: "Courses" },
  { href: "/tests", label: "Tests" },
  { href: "/books", label: "Bookstore" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const toneDot = { green: "bg-emerald-500", amber: "bg-amber-500", red: "bg-red-500", slate: "bg-slate-400" };

/** The public header: the institutional edition has no learner catalogue, cart or sign-up. */
export function SiteHeader() {
  return institutionEdition ? <InstitutionHeader /> : <LearnerHeader />;
}

const INSTITUTION_NAV = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

// Signed in, the header leads to the work; the public pages stay in the menu and the footer.
const WORK_NAV = [
  { href: "/institution", label: "My institution" },
  { href: "/institution/papers", label: "Question papers" },
  { href: "/institution/photon-expert", label: "Photon Expert" },
  { href: "/institution/question-bank", label: "Question bank" },
];

function InstitutionHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const identity = useIdentity();
  const [mobileOpen, setMobileOpen] = useState(false);
  const principal = identity.principal;
  const signedIn = !!principal && !principal.administrative && principal.roles.includes("INSTITUTION");
  // Any other signed-in site account (a learner session from before this edition) can still sign out.
  const otherAccount = !!principal && !principal.administrative && !signedIn;
  const nav = signedIn ? WORK_NAV : INSTITUTION_NAV;
  // The most specific matching entry is the current one ("Question bank" inside "My institution").
  const currentHref: string | undefined = (signedIn ? [...nav, ...INSTITUTION_NAV] : nav).filter((item) => isActive(pathname, item.href)).sort((x, y) => y.href.length - x.href.length)[0]?.href;

  function logout() {
    void signOut()
      .then(() => router.push("/"))
      .catch(() => toast({ title: "Could not sign out. Please retry.", tone: "error" }));
  }
  const linkClass = (href: string, mobile = false) =>
    cn(
      mobile ? "rounded-lg px-3 py-3 text-base font-semibold" : "rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
      href === currentHref
        ? mobile
          ? "bg-brand-50 dark:bg-brand-400/10 text-brand-700 dark:text-brand-300"
          : "text-brand-700 dark:text-brand-300"
        : mobile
          ? "text-fg hover:bg-slate-50"
          : "text-slate-600 hover:text-fg",
    );

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-surface/90 backdrop-blur-md">
      <div className="container-page flex h-16 items-center gap-4 lg:h-[72px]">
        <Logo />
        <nav aria-label="Main" className="ml-6 hidden items-center gap-1 lg:flex">
          {nav.map((item) => (
            <Link key={item.href} href={item.href} aria-current={item.href === currentHref ? "page" : undefined} className={linkClass(item.href)}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle className="hidden sm:grid" />
          {identity.status === "loading" ? (
            <Skeleton className="hidden h-9 w-32 sm:block" />
          ) : signedIn || otherAccount ? (
            <>
              {signedIn && (
                <ButtonLink href="/institution" variant="ghost" size="sm" className="hidden sm:inline-flex">
                  <Building2 /> <span className="max-w-40 truncate">{principal.displayName}</span>
                </ButtonLink>
              )}
              <button
                type="button"
                data-leaves=""
                onClick={logout}
                className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:text-fg sm:inline-flex"
              >
                <LogOut className="size-4" /> Log out
              </button>
            </>
          ) : (
            <ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`} size="sm" pill className="hidden sm:inline-flex">
              Institution sign-in
            </ButtonLink>
          )}
          <button
            type="button"
            className="grid size-10 place-items-center rounded-lg text-fg hover:bg-slate-100 lg:hidden"
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon className="size-5" />
          </button>
        </div>
      </div>
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" side="right" width="max-w-xs">
        <div className="flex items-center justify-between border-b border-line px-5 py-3 sm:hidden">
          <span className="text-sm font-semibold text-fg">Appearance</span>
          <ThemeToggle />
        </div>
        <nav aria-label="Mobile" className="flex flex-col p-3">
          {(signedIn ? [...nav, ...INSTITUTION_NAV] : nav).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              aria-current={item.href === currentHref ? "page" : undefined}
              className={linkClass(item.href, true)}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line p-4">
          {signedIn || otherAccount ? (
            <button
              type="button"
              data-leaves=""
              onClick={() => {
                setMobileOpen(false);
                logout();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-200 dark:border-red-500/30 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400"
            >
              <LogOut className="size-4" /> Log out
            </button>
          ) : (
            <ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`} onClick={() => setMobileOpen(false)} block>
              Institution sign-in
            </ButtonLink>
          )}
        </div>
      </Drawer>
    </header>
  );
}

function LearnerHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, learner, sub } = useSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const status = subscriptionLabel(sub);

  function logout() {
    if (integratedIdentity) {
      void signOut()
        .then(() => router.push("/"))
        .catch(() => toast({ title: "Could not sign out. Please retry.", tone: "error" }));
      return;
    }
    logoutLearner();
    toast({ title: "Signed out", description: "You've been signed out of the prototype session.", simulated: true });
    router.push("/");
  }

  const planLink = learner ? (
    <Link
      href="/dashboard/subscription"
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors",
        sub.status === "active"
          ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/15"
          : "border-line-strong bg-surface text-slate-700 hover:border-brand-300",
      )}
    >
      {sub.status === "active" ? <Crown className="size-4 text-emerald-600 dark:text-emerald-400" /> : <span className={cn("size-2 rounded-full", toneDot[status.tone])} />}
      {sub.status === "active" ? `Active · ${sub.daysLeft}d left` : status.label}
    </Link>
  ) : null;

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-surface/90 backdrop-blur-md">
      <div className="container-page flex h-16 items-center gap-4 lg:h-[72px]">
        {/* Signed-in phones need the room for cart, notifications and account (overflowed at ≤ 389 px) */}
        <Logo compactOnMobile={!!learner} />

        {/* Use the menu on compact screens so account controls remain reachable. */}
        <nav aria-label="Main" className="ml-6 hidden items-center gap-1 xl:flex">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(pathname, item.href) ? "page" : undefined}
              className={cn(
                "rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                isActive(pathname, item.href) ? "text-brand-700 dark:text-brand-300" : "text-slate-600 hover:text-fg",
              )}
            >
              {item.label}
            </Link>
          ))}
          {!learner && (
            <Link
              href="/subscribe"
              aria-current={isActive(pathname, "/subscribe") ? "page" : undefined}
              className={cn(
                "rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
                isActive(pathname, "/subscribe") ? "text-brand-700 dark:text-brand-300" : "text-slate-600 hover:text-fg",
              )}
            >
              Subscribe
            </Link>
          )}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle className="hidden sm:grid" />
          <CartButton />
          {ready && learner && <NotificationBell />}
          {!ready ? (
            <Skeleton className="hidden h-9 w-40 sm:block" />
          ) : learner ? (
            <>
              <div className="hidden xl:block">{planLink}</div>
              <Menu
                label="Account"
                trigger={(p) => (
                  <button
                    type="button"
                    onClick={p.toggle}
                    aria-expanded={p["aria-expanded"]}
                    aria-haspopup={p["aria-haspopup"]}
                    className="flex items-center gap-2 rounded-full border border-line py-1 pr-2.5 pl-1 transition-colors hover:border-brand-300"
                  >
                    <Avatar name={learner.name} size="sm" />
                    <span className="hidden max-w-28 truncate text-sm font-semibold text-fg sm:block">{learner.name.split(" ")[0]}</span>
                    <ChevronDown className="size-4 text-slate-400" />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <div className="border-b border-line px-2.5 pt-1.5 pb-2.5">
                      <p className="text-sm font-bold text-fg">{learner.name}</p>
                      <p className="truncate text-xs text-slate-500">{learner.email}</p>
                    </div>
                    <div className="py-1">
                      {[
                        { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard /> },
                        { href: "/dashboard/courses", label: "My courses", icon: <BookOpen /> },
                        { href: "/dashboard/attempts", label: "Attempt history", icon: <ClipboardList /> },
                        { href: "/dashboard/orders", label: "My book orders", icon: <Package /> },
                        { href: "/dashboard/subscription", label: "Subscription", icon: <CreditCard /> },
                        { href: "/dashboard/profile", label: "Profile & settings", icon: <UserRound /> },
                      ].map((i) => (
                        <MenuItem
                          key={i.href}
                          icon={i.icon}
                          onSelect={() => {
                            close();
                            router.push(i.href);
                          }}
                        >
                          {i.label}
                        </MenuItem>
                      ))}
                    </div>
                    <div className="border-t border-line pt-1">
                      <MenuItem
                        danger
                        icon={<LogOut />}
                        onSelect={() => {
                          close();
                          logout();
                        }}
                      >
                        Log out
                      </MenuItem>
                    </div>
                  </>
                )}
              </Menu>
            </>
          ) : (
            <>
              <ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`} variant="ghost" size="sm" className="hidden sm:inline-flex">
                Log in
              </ButtonLink>
              <ButtonLink href={`/signup?next=${encodeURIComponent(pathname)}`} size="sm" pill className="hidden sm:inline-flex">
                Sign up free
              </ButtonLink>
            </>
          )}
          <button
            type="button"
            className="grid size-10 place-items-center rounded-lg text-fg hover:bg-slate-100 xl:hidden"
            aria-label="Open menu"
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon className="size-5" />
          </button>
        </div>
      </div>

      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu" side="right" width="max-w-xs">
        <div className="flex items-center justify-between border-b border-line px-5 py-3 sm:hidden">
          <span className="text-sm font-semibold text-fg">Appearance</span>
          <ThemeToggle />
        </div>
        <nav aria-label="Mobile" className="flex flex-col p-3">
          {[...NAV, ...(learner ? [{ href: "/dashboard", label: "Dashboard" }] : []), { href: "/subscribe", label: learner ? "Subscription & plans" : "Subscribe" }].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              aria-current={isActive(pathname, item.href) ? "page" : undefined}
              className={cn(
                "rounded-lg px-3 py-3 text-base font-semibold",
                isActive(pathname, item.href) ? "bg-brand-50 dark:bg-brand-400/10 text-brand-700 dark:text-brand-300" : "text-fg hover:bg-slate-50",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line p-4">
          {learner ? (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <Avatar name={learner.name} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-fg">{learner.name}</p>
                  <p className="text-xs text-slate-500">{status.label}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  logout();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-200 dark:border-red-500/30 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400"
              >
                <LogOut className="size-4" /> Log out
              </button>
            </div>
          ) : (
            <div className="grid gap-2">
              <ButtonLink href={`/signup?next=${encodeURIComponent(pathname)}`} onClick={() => setMobileOpen(false)} block>
                Sign up free
              </ButtonLink>
              <ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`} onClick={() => setMobileOpen(false)} variant="secondary" block>
                Log in
              </ButtonLink>
            </div>
          )}
        </div>
      </Drawer>
    </header>
  );
}
