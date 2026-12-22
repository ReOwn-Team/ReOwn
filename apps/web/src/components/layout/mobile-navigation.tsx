"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Heart, Home, MessageCircle, Plus, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth/provider";
import { useMock } from "@/mocks/store";
import { unreadDescription, unreadLabel, useUnreadChatCount } from "@/lib/chat/unread";
import "./mobile-navigation.css";

export function MobileNav() {
    const path = usePathname();
    const router = useRouter();
    const auth = useAuth();
    const { requireAuth, user, setAuthOpen } = useMock();
    const unread = useUnreadChatCount(Boolean(user));
    if (path === "/checkout") return null;
    const active =
        path === "/sell"
            ? "/sell"
            : ["/account", "/orders", "/listings", "/sales"].some((prefix) =>
                    path.startsWith(prefix),
                )
              ? "/account"
              : path.startsWith("/messages")
                ? "/messages"
                : path.startsWith("/saved")
                  ? "/saved"
                  : path === "/browse" || path === "/"
                    ? "/browse"
                    : "";
    return (
        <nav
            className="mobile-nav mobile-glass-nav mobile-dock"
            aria-label="Điều hướng mobile"
        >
            <Link
                className="mobile-tab"
                href="/browse"
                aria-current={path === "/browse" ? "page" : undefined}
                data-active={active === "/browse" ? "true" : undefined}
            >
                <Home aria-hidden="true" />
                <span>Khám phá</span>
            </Link>
            <Link
                className="mobile-tab"
                href="/saved"
                aria-current={path === "/saved" ? "page" : undefined}
                data-active={active === "/saved" ? "true" : undefined}
            >
                <Heart aria-hidden="true" />
                <span>Đã lưu</span>
            </Link>
            <Link
                className="mobile-tab mobile-tab--sell"
                href="/sell"
                aria-current={active === "/sell" ? "page" : undefined}
                data-active={active === "/sell" ? "true" : undefined}
                onNavigate={(event) => {
                    event.preventDefault();
                    requireAuth(() => router.push("/sell"));
                }}
            >
                <span className="mobile-sell-fab" aria-hidden="true">
                    <Plus />
                </span>
                <span>Đăng bán</span>
            </Link>
            <Link
                className="mobile-tab"
                href="/messages"
                aria-current={path === "/messages" ? "page" : undefined}
                data-active={active === "/messages" ? "true" : undefined}
            >
                <span className="mobile-tab-icon">
                    <MessageCircle aria-hidden="true" />
                    {unread > 0 && (
                        <span className="unread-badge">
                            <span aria-hidden="true">{unreadLabel(unread)}</span>
                            <span className="sr-only">{`, ${unreadDescription(unread)}`}</span>
                        </span>
                    )}
                </span>
                <span>Tin nhắn</span>
            </Link>
            {user && auth.status !== "checking" ? (
                <Link
                    className="mobile-tab"
                    href="/account"
                    aria-label={`Tài khoản ${user.name}`}
                    aria-current={path === "/account" ? "page" : undefined}
                    data-active={active === "/account" ? "true" : undefined}
                >
                    <UserRound aria-hidden="true" />
                    <span>Tài khoản</span>
                </Link>
            ) : (
                <button
                    className="mobile-tab"
                    type="button"
                    aria-label="Đăng nhập / Đăng ký"
                    disabled={auth.status === "checking"}
                    aria-busy={auth.status === "checking"}
                    onClick={() => setAuthOpen(true)}
                >
                    <UserRound aria-hidden="true" />
                    <span>Đăng nhập</span>
                </button>
            )}
        </nav>
    );
}
