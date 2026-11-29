"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { Suspense, type ReactNode } from "react";

function PublicSegment({ children }: { children: ReactNode }) {
  return useSelectedLayoutSegment() === "dashboard" ? null : children;
}

export function PublicChrome({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}><PublicSegment>{children}</PublicSegment></Suspense>;
}
