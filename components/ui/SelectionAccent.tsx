"use client";

import { useLayoutEffect, useRef } from "react";
import styles from "./selection-accent.module.css";

export default function SelectionAccent({ active, selector, anchor = "bottom", className }: {
  active: string | null;
  selector: string;
  anchor?: "top" | "bottom";
  className: string;
}) {
  const accent = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const marker = accent.current;
    const rail = marker?.parentElement;
    const target = active ? rail?.querySelector<HTMLElement>(selector) : null;
    if (!marker || !rail || !target) return;

    const position = () => {
      const railRect = rail.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const x = targetRect.left + targetRect.width / 2 - railRect.left - rail.clientLeft + rail.scrollLeft;
      const edge = anchor === "top" ? targetRect.top : targetRect.bottom;
      const y = edge - railRect.top - rail.clientTop + rail.scrollTop;
      marker.style.setProperty("--selection-x", `${x}px`);
      marker.style.setProperty("--selection-y", `${y}px`);
      marker.style.setProperty("--selection-width", `${targetRect.width}px`);
      marker.dataset.positioned = "";
    };

    position();
    if (typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(position);
    resize.observe(rail);
    resize.observe(target);
    return () => resize.disconnect();
  }, [active, selector, anchor]);

  return <span ref={accent} className={`${styles.marker} ${className}`} aria-hidden="true" hidden={!active} />;
}
