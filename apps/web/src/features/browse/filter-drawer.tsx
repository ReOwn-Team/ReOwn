"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * Native <dialog> drawer for the browse filters: right-side panel on desktop,
 * bottom sheet on mobile (see browse.css). showModal() gives the focus trap,
 * Esc handling and inert background; focus returns to the opener on close.
 */
export function FilterDrawer({
  title,
  children,
  footer,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);

  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    element?.showModal();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = oldOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  function requestClose() {
    if (closing.current) return;
    closing.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setLeaving(true);
    // The animationend handler closes; this covers suppressed animations.
    window.setTimeout(onClose, 320);
  }

  return (
    <dialog
      ref={ref}
      className="browse-drawer"
      aria-label={title}
      data-state={leaving ? "closing" : "open"}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="browse-drawer__panel">
        <header className="browse-drawer__head">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Đóng"
            onClick={requestClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="browse-drawer__body">{children}</div>
        <footer className="browse-drawer__foot">{footer}</footer>
      </div>
    </dialog>
  );
}
