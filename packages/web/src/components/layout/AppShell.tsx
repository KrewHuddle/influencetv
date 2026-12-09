"use client";
import { usePathname } from "next/navigation";
import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";
import { MobileNav } from "./MobileNav";
import { CartDrawer } from "@/components/shop/CartDrawer";

// Global chrome. Viewer pages get the top navigation and footer. Admin +
// Studio render bare — both route groups mount their own left asides.
export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const bare = path.startsWith("/admin") || path.startsWith("/studio");
  // Transit TV's feed fills the screen between the header and the bottom bar.
  const feed = path === "/transit";

  // The TV interface is its own full-screen surface: no site chrome at all.
  if (path === "/tv" || path.startsWith("/tv/")) return <>{children}</>;

  if (bare) {
    return (
      <>
        <main id="content" className="min-h-screen">
          {children}
        </main>
        <CartDrawer />
      </>
    );
  }

  return (
    <>
      <SiteHeader />
      <main
        id="content"
        className={`${feed ? "" : "min-h-screen pb-20 lg:pb-0"} ${path === "/" ? "" : "pt-[var(--topbar-h)]"}`}
      >
        {children}
      </main>
      {feed ? null : <SiteFooter />}
      <MobileNav />
      <CartDrawer />
    </>
  );
}
