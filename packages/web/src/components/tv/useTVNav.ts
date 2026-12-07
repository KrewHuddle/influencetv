"use client";
import { useEffect } from "react";

/**
 * Remote-control navigation for the TV pages.
 *
 * Every selectable element carries `data-tv` and sits inside a `data-tv-row`
 * container, itself inside a `data-tv-section` (heading + row). Left/Right move within a row; Up/Down move to the nearest row
 * and land on the element closest horizontally. Real DOM focus is used, so
 * Enter activates links and buttons natively and :focus styles do the rest.
 *
 * `onBack` runs for the remote's Back button (delivered as Escape, keyCode 27,
 * by the TV shells) and for Backspace on a keyboard.
 */
export function useTVNav({ onBack, ready = true }: { onBack?: () => void; ready?: boolean } = {}) {
  useEffect(() => {
    const items = () => Array.from(document.querySelectorAll<HTMLElement>("[data-tv]")).filter((el) => el.offsetParent !== null);
    const rowOf = (el: Element | null) => el?.closest<HTMLElement>("[data-tv-row]") ?? null;
    const centerX = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    const focus = (el: HTMLElement | undefined | null, smooth = true) => {
      if (!el) return;
      const behavior = smooth ? "smooth" : "auto";
      el.focus({ preventScroll: true });
      // Bring the tile's whole section (heading + row) to the top of the
      // scrolling area, then centre the tile within its row.
      el.closest("[data-tv-section]")?.scrollIntoView({ block: "start", behavior });
      const row = rowOf(el);
      if (row) {
        const target = el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
        row.scrollTo({ left: Math.max(0, target), behavior });
      }
    };

    // Come back to the tile you left (after watching something), else start
    // on the element marked as the entry point, else the first one.
    const memoryKey = `tv-focus:${window.location.pathname}`;
    if (ready && !rowOf(document.activeElement)) {
      const all = items();
      let last: string | null = null;
      try {
        last = sessionStorage.getItem(memoryKey);
      } catch {
        /* storage unavailable: start fresh */
      }
      const remembered = last ? all.find((el) => el.getAttribute("href") === last) : undefined;
      focus(remembered ?? all.find((el) => el.dataset.tv === "start") ?? all[0], false);
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Backspace" || e.key === "GoBack" || e.key === "BrowserBack" || e.keyCode === 27) {
        if (onBack) {
          e.preventDefault();
          onBack();
        }
        return;
      }
      const dir = { ArrowLeft: "l", ArrowRight: "r", ArrowUp: "u", ArrowDown: "d" }[e.key];
      if (!dir) return;
      e.preventDefault();

      const all = items();
      const active = document.activeElement as HTMLElement | null;
      const row = rowOf(active);
      if (!active || !row) return focus(all[0]);

      if (dir === "l" || dir === "r") {
        const inRow = all.filter((el) => rowOf(el) === row);
        const at = inRow.indexOf(active);
        return focus(inRow[at + (dir === "r" ? 1 : -1)]);
      }

      const rows = Array.from(new Set(all.map(rowOf))).filter(Boolean) as HTMLElement[];
      const target = rows[rows.indexOf(row) + (dir === "d" ? 1 : -1)];
      if (!target) return;
      const x = centerX(active);
      const candidates = all.filter((el) => rowOf(el) === target);
      // A row remembers where you were in it; otherwise take the nearest tile.
      const remembered = candidates.find((el) => el.dataset.tvLast === "1");
      const nearest = candidates.reduce<HTMLElement | undefined>(
        (best, el) => (!best || Math.abs(centerX(el) - x) < Math.abs(centerX(best) - x) ? el : best),
        undefined
      );
      focus(remembered ?? nearest);
    };

    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      const row = rowOf(el);
      if (!row || !el.matches("[data-tv]")) return;
      row.querySelectorAll<HTMLElement>("[data-tv-last]").forEach((n) => delete n.dataset.tvLast);
      el.dataset.tvLast = "1";
      const href = el.getAttribute("href");
      if (href) {
        try {
          sessionStorage.setItem(memoryKey, href);
        } catch {
          /* storage unavailable */
        }
      }
    };

    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [onBack, ready]);
}

/** Ask the TV app shell to close the app (no-op in a normal browser). */
export function exitTVApp() {
  const bridge = (window as unknown as { ReactNativeWebView?: { postMessage: (m: string) => void } }).ReactNativeWebView;
  bridge?.postMessage(JSON.stringify({ type: "exit" }));
}
