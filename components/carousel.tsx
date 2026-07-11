"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Horizontal card rail: native overflow-x scroll with scroll-snap, plus page
// arrows that scrollBy ~one viewport. Each arrow hides when the rail can't
// scroll that direction, so a non-scrollable rail shows neither. No library.
export function Carousel({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setAtStart(el.scrollLeft <= 1);
    setAtEnd(el.scrollLeft >= max - 1);
  }, []);

  // Recheck on mount, on content change, and on resize.
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, children]);

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: "smooth" });
  };

  const arrow =
    "absolute top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-neutral-300 bg-white text-lg leading-none text-neutral-700 shadow-sm transition-colors hover:border-neutral-400";

  return (
    <div className="relative">
      {!atStart && (
        <button type="button" aria-label="Scroll left" onClick={() => page(-1)} className={`${arrow} left-0`}>
          ‹
        </button>
      )}
      <ul ref={ref} onScroll={update} className="no-scrollbar flex snap-x gap-5 overflow-x-auto pb-2">
        {children}
      </ul>
      {!atEnd && (
        <button type="button" aria-label="Scroll right" onClick={() => page(1)} className={`${arrow} right-0`}>
          ›
        </button>
      )}
    </div>
  );
}

// Neutral placeholder while a shelf's request is in flight. Plain blocks.
export function CarouselSkeleton() {
  return (
    <ul className="flex gap-5 overflow-hidden pb-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <li key={i} className="w-[160px] shrink-0">
          <div className="aspect-[3/4] bg-neutral-100" />
          <div className="mt-2 h-3 w-3/4 bg-neutral-100" />
        </li>
      ))}
    </ul>
  );
}
