"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useRouter } from "@bprogress/next/app";
import { toast } from "sonner";

const GUARD_TOAST_ID = "unsaved-changes-guard";

/**
 * Prompts for confirmation via Sonner before navigating away via in-app links,
 * and uses the browser's native beforeunload prompt on tab close / reload.
 */
export function useUnsavedChangesGuard(isDirty: boolean) {
  const router = useRouter();
  const pathname = usePathname();
  const bypassRef = useRef(false);

  useEffect(() => {
    if (!isDirty) {
      toast.dismiss(GUARD_TOAST_ID);
      return;
    }

    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (bypassRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    }

    function handleDocumentClick(e: MouseEvent) {
      if (bypassRef.current) return;
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }

      if (url.origin !== window.location.origin) return;
      if (url.pathname === pathname && url.search === window.location.search) return;

      e.preventDefault();
      e.stopPropagation();

      const destination = `${url.pathname}${url.search}${url.hash}`;
      toast("Leave without saving?", {
        id: GUARD_TOAST_ID,
        description: "You have unsaved contract details in this form.",
        duration: Infinity,
        action: {
          label: "Leave",
          onClick: () => {
            bypassRef.current = true;
            router.push(destination);
          },
        },
        cancel: {
          label: "Stay",
          onClick: () => {
            toast.dismiss(GUARD_TOAST_ID);
          },
        },
      });
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleDocumentClick, true);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleDocumentClick, true);
      toast.dismiss(GUARD_TOAST_ID);
    };
  }, [isDirty, pathname, router]);
}
