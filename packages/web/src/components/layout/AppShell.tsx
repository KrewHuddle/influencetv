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

  // The home billboard runs up underneath the (transparent) header; every
  // other page starts below it.
  const underHeader = path === "/";

  return (
    <>
      <SiteHeader />
      <main
        id="content"
        className={`min-h-screen pb-20 lg:pb-0 ${underHeader ? "" : "pt-[var(--topbar-h)]"}`}
      >
        {children}
      </main>
      <SiteFooter />
      <MobileNav />
      <CartDrawer />
    </>
  );
}
