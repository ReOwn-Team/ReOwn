"use client";

import { ChevronDown } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { FigmaIcon, type FigmaIconName } from "@/components/icons/figma-icon";

export type CategoryLink = { href: string; label: string; icon: FigmaIconName };

/**
 * Desktop "Danh mục" disclosure that sits beside the search field. It keeps the
 * previous primary navigation intact (same links, same aria-current logic) and
 * is operable by keyboard: Enter/Space/ArrowDown open it, ArrowUp/Down/Home/End
 * move between links, Escape closes and returns focus to the trigger. Hidden
 * below 768px where the mobile menu owns navigation.
 */
export function CategoryMenu({ links }: { links: CategoryLink[] }) {
    const pathname = usePathname();
    const params = useSearchParams();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelId = useId();

    function close(returnFocus = false) {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }

    function items() {
        return Array.from(
            rootRef.current?.querySelectorAll<HTMLAnchorElement>(
                ".category-menu__panel a",
            ) ?? [],
        );
    }

    useEffect(() => {
        if (!open) return;
        function onPointerDown(event: PointerEvent) {
            if (!rootRef.current?.contains(event.target as Node)) {
                setOpen(false);
            }
        }
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
    }, [open]);

    function onKeyDown(event: KeyboardEvent) {
        if (event.key === "Escape" && open) {
            event.preventDefault();
            close(true);
            return;
        }
        const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
        if (!keys.includes(event.key)) return;
        if (!open) {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                setOpen(true);
                requestAnimationFrame(() => items()[0]?.focus());
            }
            return;
        }
        const list = items();
        if (!list.length) return;
        event.preventDefault();
        const index = list.indexOf(document.activeElement as HTMLAnchorElement);
        let next = 0;
        if (event.key === "ArrowDown") next = (index + 1) % list.length;
        else if (event.key === "ArrowUp")
            next = index <= 0 ? list.length - 1 : index - 1;
        else if (event.key === "End") next = list.length - 1;
        list[next]?.focus();
    }

    function isCurrent(href: string) {
        const [path, search] = href.split("?");
        return (
            pathname === path &&
            Array.from(new URLSearchParams(search)).every(
                ([key, value]) => params.get(key) === value,
            )
        );
    }

    return (
        <div
            ref={rootRef}
            className="category-menu"
            onKeyDown={onKeyDown}
            onBlur={(event) => {
                const next = event.relatedTarget as Node | null;
                if (open && next && !rootRef.current?.contains(next)) {
                    setOpen(false);
                }
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                className="category-menu__trigger"
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                onClick={() => setOpen((value) => !value)}
            >
                <span>Danh mục</span>
                <ChevronDown size={16} aria-hidden="true" />
            </button>
            {open && (
                <nav
                    id={panelId}
                    className="category-menu__panel"
                    aria-label="Điều hướng chính"
                >
                    <ul>
                        <li>
                            <Link
                                href="/browse"
                                className="header-category"
                                onClick={() => close()}
                            >
                                <Image
                                    src="/figma/assets/nav-category.svg"
                                    width={19}
                                    height={19}
                                    alt=""
                                    aria-hidden="true"
                                />
                                <span>Danh mục sản phẩm</span>
                            </Link>
                        </li>
                        {links.map((link) => (
                            <li key={link.label}>
                                <Link
                                    href={link.href}
                                    aria-current={
                                        isCurrent(link.href) ? "page" : undefined
                                    }
                                    onClick={() => close()}
                                >
                                    <FigmaIcon name={link.icon} />
                                    {link.label}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </nav>
            )}
        </div>
    );
}
