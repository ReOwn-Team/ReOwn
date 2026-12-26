"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "light" | "dark";

const STORAGE_KEY = "reown-theme";
const listeners = new Set<() => void>();

function readTheme(): Theme {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribe(callback: () => void) {
    listeners.add(callback);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => {
        if (!localStorage.getItem(STORAGE_KEY)) {
            applyTheme(media.matches ? "dark" : "light", false);
        }
    };
    media.addEventListener("change", onSystemChange);
    return () => {
        listeners.delete(callback);
        media.removeEventListener("change", onSystemChange);
    };
}

function applyTheme(theme: Theme, persist: boolean) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
        try {
            localStorage.setItem(STORAGE_KEY, theme);
        } catch {
            /* lưu trữ bị chặn, giữ theo phiên hiện tại */
        }
    }
    listeners.forEach((listener) => listener());
}

export function ThemeToggle() {
    const theme = useSyncExternalStore<Theme>(subscribe, readTheme, () => "light");
    useEffect(() => {
        const colors = getComputedStyle(document.documentElement);
        document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach(meta => {
            meta.content = colors.getPropertyValue(meta.media.includes("max-width") ? "--brand" : "--surface").trim();
        });
    }, [theme]);
    const next: Theme = theme === "dark" ? "light" : "dark";
    const Icon = theme === "dark" ? Sun : Moon;
    return (
        <button
            type="button"
            className="theme-toggle"
            aria-label={
                theme === "dark"
                    ? "Chuyển sang giao diện sáng"
                    : "Chuyển sang giao diện tối"
            }
            onClick={() => applyTheme(next, true)}
        >
            <Icon size={20} aria-hidden="true" suppressHydrationWarning />
        </button>
    );
}
