"use client";
import { usePathname } from "next/navigation";
import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";
import { MobileNav } from "./MobileNav";
import { CartDrawer } from "@/components/shop/CartDrawer";
import { ProductPanel } from "@/components/shop/ProductPanel";

// Global chrome. Viewer pages get the top navigation and footer. Admin +
// Studio render bare — both route groups mount their own left asides.
export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const bare = path.startsWith("/admin") || path.startsWith("/studio");

  // The TV interface, and the embed shown on partners' own websites, are
  // their own surfaces: no site chrome at all.
  if (path === "/tv" || path.startsWith("/tv/") || path.startsWith("/embed/")) return <>{children}</>;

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
        className={`min-h-screen pb-20 lg:pb-0 ${path === "/" ? "" : "pt-[var(--topbar-h)]"}`}
      >
        {children}
      </main>
      <SiteFooter />
      <MobileNav />
      <CartDrawer />
      <ProductPanel />
    </>
  );
}
