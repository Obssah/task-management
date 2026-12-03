"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Renders its children once they scroll near the viewport, so code below the fold (and its
 * lazy chunks) never loads with the first screen (SPEC.md §12).
 */
export function WhenVisible({
  children,
  placeholder,
  margin = "200px",
}: {
  children: ReactNode;
  placeholder: ReactNode;
  margin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, margin]);
  return shown ? <>{children}</> : <div ref={ref}>{placeholder}</div>;
}
