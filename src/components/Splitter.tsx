import { useCallback, useState } from "react";

/** Breite, die sich die App über Neustarts hinweg merkt. */
export function useStoredWidth(key: string, initial: number, min: number, max: number): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem(key));
      return v >= min && v <= max ? v : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (w: number) => {
      const clamped = Math.round(Math.min(max, Math.max(min, w)));
      setWidth(clamped);
      try {
        localStorage.setItem(key, String(clamped));
      } catch {
        /* nicht schlimm */
      }
    },
    [key, min, max],
  );
  return [width, set];
}

/** Griff zwischen zwei Spalten: mit der Maus ziehen oder mit den Pfeiltasten verstellen. */
export function Splitter({ label, width, onChange }: { label: string; width: number; onChange: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={"splitter" + (dragging ? " dragging" : "")}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      tabIndex={0}
      title="Ziehen, um die Breite zu ändern. Doppelklick setzt sie zurück."
      onPointerDown={(e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startW = width;
        setDragging(true);
        document.body.classList.add("resizing");
        const target = e.currentTarget;
        // Zeiger festhalten: auch beim Loslassen außerhalb des Fensters kommt das Ende an
        try {
          target.setPointerCapture(e.pointerId);
        } catch {
          /* nicht unterstützt */
        }
        const move = (ev: PointerEvent) => onChange(startW + ev.clientX - startX);
        const up = () => {
          setDragging(false);
          document.body.classList.remove("resizing");
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          window.removeEventListener("blur", up);
          try {
            target.releasePointerCapture(e.pointerId);
          } catch {
            /* schon freigegeben */
          }
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
        window.addEventListener("blur", up);
      }}
      onDoubleClick={() => onChange(-1)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") onChange(width - 20);
        if (e.key === "ArrowRight") onChange(width + 20);
      }}
    />
  );
}
