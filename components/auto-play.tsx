"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

// Auto-play engine. Mounted once in the root layout so it drives every route.
// Nearly all app state is URL-driven, so a step is just a URL to reach plus a
// caption and a dwell. Two effects that are not URL state get special steps:
// `type` advances the q param one character at a time, and desk / preset ride
// on ordinary params the storefront already reads.
//
// Activation is the autoplay=1 param, so the engine survives its own
// navigations. ESC (or clicking the toggle) strips the param and the loop
// stops on whatever screen it is on.

const TYPE_MS = 120; // per-character delay for the search-as-you-type step

// Absolute navigation: replace the whole URL (used to reset or to open a
// product page). patch: merge params into the current storefront URL.
// type: type this text into q, one character per TYPE_MS, then dwell.
// spot: the zone to spotlight this step; written as the `spot` URL param so the
// component that owns the zone renders a pulsing ring. url steps bake spot into
// their literal; patch/type steps carry it here and the engine merges it.
type Step = { caption: string; dwellMs: number; spot?: string } & (
  | { url: string }
  | { patch: Record<string, string | null> }
  | { type: string }
);

function buildScript(firstHistoryByPersona: Record<string, string>): Step[] {
  const jamesProduct = `/product/${firstHistoryByPersona.james}?autoplay=1&persona=james`;
  return [
    {
      // Absolute reset: clears q, filters, preset, and desk so every cycle
      // starts on a clean personalized home. spot=profile baked in.
      url: "/?autoplay=1&persona=maya&spot=profile",
      caption: "Four personalized rows, four Qdrant requests. Every row is ranked for Maya.",
      dwellMs: 5000,
    },
    {
      type: "waterproof hiking boots",
      spot: "search",
      caption: "Hybrid search: dense and sparse retrieval fused server-side, embedded in-cluster.",
      dwellMs: 4500,
    },
    {
      patch: { dept: "Women", pmax: "150" },
      spot: "dept",
      caption: "Facet filters run inside the same request, during index traversal.",
      dwellMs: 4500,
    },
    {
      patch: { preset: "winter-high-margin" },
      spot: "campaign",
      caption: "One campaign flip rewrites the scoring formula. The wall reorders in a single request.",
      dwellMs: 5500,
    },
    {
      patch: {},
      spot: "desk-button",
      caption: "Open the Merchandiser Desk to see the formula behind the ranking.",
      dwellMs: 2200,
    },
    {
      patch: { desk: "1" },
      spot: "desk-campaigns",
      caption: "The desk shows the live formula and what the flip changed: cards moved, margin up.",
      dwellMs: 5500,
    },
    {
      patch: { desk: null, persona: "james" },
      spot: "profile",
      caption: "Same query, different shopper. A vector built from their purchase history joins the query as a third retrieval signal.",
      dwellMs: 5000,
    },
    {
      url: jamesProduct,
      caption: "Similar items come from the Recommend API, same engine, no extra service.",
      dwellMs: 5500,
    },
  ];
}

export function AutoPlay({
  firstHistoryByPersona,
}: {
  firstHistoryByPersona: Record<string, string>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const active = sp.get("autoplay") === "1";

  // Latest URL, read inside timers so the loop never re-subscribes on nav.
  const spRef = useRef(sp);
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    spRef.current = sp;
    pathnameRef.current = pathname;
  });

  const [caption, setCaption] = useState<string | null>(null);
  // Flipped synchronously by the ESC handler: a pending timer must not run a
  // step (and re-add autoplay=1) in the gap before React unmounts the loop.
  const stoppedRef = useRef(false);

  // Merge params into the current URL, always keeping autoplay=1.
  const patchUrl = (patch: Record<string, string | null>, path: string) => {
    const next = new URLSearchParams(spRef.current.toString());
    next.set("autoplay", "1");
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    router.replace(`${path}?${next.toString()}`, { scroll: false });
  };

  // The loop. Only depends on `active`: turning autoplay on starts one
  // setTimeout chain, turning it off (ESC / toggle / unmount) cancels it.
  useEffect(() => {
    if (!active) return;
    const script = buildScript(firstHistoryByPersona);
    let cancelled = false;
    stoppedRef.current = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let i = 0;

    const schedule = (ms: number, fn: () => void) => {
      timer = setTimeout(() => {
        if (!cancelled && !stoppedRef.current) fn();
      }, ms);
    };

    const advance = () => {
      i = (i + 1) % script.length;
      run();
    };

    const run = () => {
      if (cancelled) return;
      const step = script[i];
      setCaption(step.caption);

      // spot rides on every patch/type navigation; url steps bake it in.
      const spot = "spot" in step ? step.spot ?? null : null;
      if ("type" in step) {
        // Type into q one character at a time, then dwell, then advance.
        let n = 1;
        const tick = () => {
          if (cancelled) return;
          patchUrl({ q: step.type.slice(0, n), spot }, "/");
          if (n < step.type.length) {
            n++;
            schedule(TYPE_MS, tick);
          } else {
            schedule(step.dwellMs, advance);
          }
        };
        tick();
      } else if ("url" in step) {
        router.replace(step.url, { scroll: false });
        schedule(step.dwellMs, advance);
      } else {
        patchUrl({ ...step.patch, spot }, "/");
        schedule(step.dwellMs, advance);
      }
    };

    run();
    return () => {
      cancelled = true; // guards against a double-advance under strict mode
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // ESC exits instantly from anywhere: drop autoplay, stay on this screen.
  // Capture phase + stopImmediatePropagation so this wins over the merchandiser
  // desk's own Escape-to-close when the desk is open mid-loop; the desk param is
  // cleared here so the exit lands on a clean screen.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      stoppedRef.current = true; // kill pending timers before the URL settles
      const next = new URLSearchParams(spRef.current.toString());
      next.delete("autoplay");
      next.delete("desk");
      next.delete("spot");
      const qs = next.toString();
      router.replace(qs ? `${pathnameRef.current}?${qs}` : pathnameRef.current, { scroll: false });
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [active, router]);

  if (!active || !caption) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-[60] max-w-[min(90vw,640px)] -translate-x-1/2 rounded-md bg-neutral-950 px-5 py-3 text-center shadow-lg">
      <p className="text-sm text-white">{caption}</p>
      <p className="mt-1 text-[11px] text-neutral-400">Press ESC to Exit</p>
    </div>
  );
}
