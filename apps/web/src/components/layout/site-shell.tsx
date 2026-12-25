"use client";

import { AnimatePresence, motion } from "motion/react";
import {
    useMotionTokens,
    useShouldReduceMotion,
} from "@animate-ui/react/utils/motion";
import {
    CheckCircle2,
    Menu,
    Info,
    X,
    UserRound,
    ShoppingBag,
    Tag,
    Package,
    LogOut,
    MessageCircle,
    Heart,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMock } from "@/mocks/store";
import { useAuth } from "@/lib/auth/provider";
import { authSession } from "@/lib/auth/session";
import { errorMessage } from "@/lib/auth/errors";
import { DropdownMenu } from "radix-ui";
import { MobileMenu } from "./mobile-menu";
import { ThemeToggle } from "./theme-toggle";
import { FigmaIcon, type FigmaIconName } from "@/components/icons/figma-icon";
import {
    unreadDescription,
    unreadLabel,
    useUnreadChatCount,
} from "@/lib/chat/unread";

import { NotificationBell } from "./notification-bell";
import { CategoryMenu } from "./category-menu";
import "./site-header.css";

export { MobileNav } from "./mobile-navigation";

const navLinks: { href: string; label: string; icon: FigmaIconName }[] = [
    { href: "/browse?viewed=1", label: "Đã xem gần đây", icon: "viewed" },
    { href: "/browse?sort=new", label: "Sản phẩm mới đăng", icon: "clock" },
    {
        href: "/browse?budget=500000",
        label: "Tìm theo ngân sách",
        icon: "wallet",
    },
    { href: "/saved", label: "Sản phẩm đã lưu", icon: "saved" },
];
export function Header() {
    const pathname = usePathname();
    const router = useRouter();
    const params = useSearchParams();
    const { user, setAuthOpen, requireAuth, notify } = useMock();
    const auth = useAuth();
    const visibleUser = user;
    const checkingSession = auth.status === "checking";
    const unread = useUnreadChatCount(Boolean(visibleUser));
    const [query, setQuery] = useState<string | null>(null);
    const [menuTrigger, setMenuTrigger] = useState<HTMLElement | null>(null);
    const [accountOpen, setAccountOpen] = useState(false);
    const [loggingOut, setLoggingOut] = useState(false);
    const [logoutError, setLogoutError] = useState("");
    const [scrolled, setScrolled] = useState(false);
    useEffect(() => {
        // 48px is the mobile search row plus its gap (mobile-navigation.css).
        const update = () => setScrolled(window.scrollY >= 48);
        update();
        window.addEventListener("scroll", update, { passive: true });
        return () => window.removeEventListener("scroll", update);
    }, []);
    const hoverOpened = useRef(false);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (closeTimer.current) clearTimeout(closeTimer.current);
        },
        [],
    );
    function cancelAccountClose() {
        if (closeTimer.current) clearTimeout(closeTimer.current);
    }
    function closeAccountOnLeave() {
        cancelAccountClose();
        closeTimer.current = setTimeout(() => {
            if (hoverOpened.current) {
                hoverOpened.current = false;
                setAccountOpen(false);
            }
        }, 200);
    }
    async function logout() {
        if (loggingOut) return;
        hoverOpened.current = false;
        setLoggingOut(true);
        setLogoutError("");
        try {
            await authSession.logout();
            setAccountOpen(false);
            notify("Đã đăng xuất.");
            router.replace("/account");
        } catch (error) {
            setLogoutError(errorMessage(error));
        } finally {
            setLoggingOut(false);
        }
    }
    function submitSearch(event: FormEvent) {
        event.preventDefault();
        const q = (query ?? params.get("q") ?? "").trim();
        router.push(q ? `/browse?q=${encodeURIComponent(q)}` : "/browse");
        setQuery(null);
    }
    return (
        <header className="site-header" data-scrolled={scrolled || undefined}>
            <div className="container header-top">
                <button
                    className="header-menu-button"
                    type="button"
                    aria-label={
                        unread
                            ? `Mở menu điều hướng, ${unreadDescription(unread)}`
                            : "Mở menu điều hướng"
                    }
                    aria-haspopup="dialog"
                    aria-expanded={Boolean(menuTrigger)}
                    onClick={(event) => setMenuTrigger(event.currentTarget)}
                >
                    <Menu aria-hidden="true" />
                </button>
                <Link
                    href="/"
                    className="logo-tile"
                    aria-label="ReOwn, trang chủ"
                >
                    <picture>
                        <Image
                            src="/logo.png"
                            alt="ReOwn"
                            width={144}
                            height={48}
                            priority
                        />
                    </picture>
                </Link>
                <div className="header-find">
                <CategoryMenu links={navLinks} />
                <form
                    className="header-search"
                    role="search"
                    onSubmit={submitSearch}
                >
                    <input
                        type="search"
                        value={query ?? params.get("q") ?? ""}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Tìm kiếm sản phẩm"
                        aria-label="Tìm kiếm sản phẩm"
                    />
                    <button type="submit" aria-label="Tìm kiếm">
                        <FigmaIcon name="search" dark />
                    </button>
                </form>
                </div>
                <div className="header-actions">
                    <Link
                        href="/saved"
                        className="header-icon-button header-icon-button--saved"
                        aria-label="Đã lưu"
                        aria-current={pathname === "/saved" ? "page" : undefined}
                    >
                        <Heart size={20} strokeWidth={1.75} aria-hidden="true" />
                    </Link>
                    {visibleUser && <NotificationBell />}
                    {visibleUser && (
                        <Link
                            href="/messages"
                            className="header-icon-button header-icon-button--messages"
                            aria-label={
                                unread
                                    ? `Tin nhắn, ${unreadDescription(unread)}`
                                    : "Tin nhắn"
                            }
                            aria-current={
                                pathname.startsWith("/messages")
                                    ? "page"
                                    : undefined
                            }
                        >
                            <MessageCircle
                                size={20}
                                strokeWidth={1.75}
                                aria-hidden="true"
                            />
                            {unread > 0 && (
                                <span
                                    className="unread-badge unread-badge--dot"
                                    aria-hidden="true"
                                >
                                    {unreadLabel(unread)}
                                </span>
                            )}
                        </Link>
                    )}
                    <ThemeToggle />
                    {checkingSession ? (
                        <button
                            className="header-account"
                            type="button"
                            disabled
                            aria-label="Đăng nhập / Đăng ký"
                            aria-busy="true"
                        >
                            <span className="account-icon">
                                <FigmaIcon name="user" />
                            </span>
                            <span>Đăng nhập / Đăng ký</span>
                        </button>
                    ) : visibleUser ? (
                        <DropdownMenu.Root
                            open={accountOpen}
                            modal={false}
                            onOpenChange={(open) => {
                                hoverOpened.current = false;
                                setAccountOpen(open);
                            }}
                        >
                            <DropdownMenu.Trigger asChild>
                                <button
                                    className="header-account header-account--member"
                                    type="button"
                                    aria-label={
                                        unread
                                            ? `Tài khoản ${visibleUser.name}, ${unreadDescription(unread)}`
                                            : `Tài khoản ${visibleUser.name}`
                                    }
                                    onPointerEnter={(event) => {
                                        if (event.pointerType !== "mouse")
                                            return;
                                        cancelAccountClose();
                                        if (!accountOpen) {
                                            hoverOpened.current = true;
                                            setAccountOpen(true);
                                        }
                                    }}
                                    onPointerLeave={(event) => {
                                        if (event.pointerType === "mouse")
                                            closeAccountOnLeave();
                                    }}
                                    onPointerDown={(event) => {
                                        if (
                                            event.button === 0 &&
                                            hoverOpened.current
                                        ) {
                                            event.preventDefault();
                                            hoverOpened.current = false;
                                            event.currentTarget.focus();
                                        }
                                    }}
                                >
                                    <span className="account-icon">
                                        <FigmaIcon name="user" />
                                        {unread > 0 && (
                                            <span
                                                className="unread-badge unread-badge--dot"
                                                aria-hidden="true"
                                            >
                                                {unreadLabel(unread)}
                                            </span>
                                        )}
                                    </span>
                                    <span>{visibleUser.name}</span>
                                </button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                                <DropdownMenu.Content
                                    className="header-account-menu"
                                    align="start"
                                    sideOffset={4}

                                    onPointerEnter={cancelAccountClose}
                                    onPointerLeave={(event) => {
                                        if (event.pointerType === "mouse")
                                            closeAccountOnLeave();
                                    }}
                                >
                                    <div className="header-account-menu__identity">
                                        <span className="header-account-menu__avatar">
                                            <UserRound
                                                size={20}
                                                aria-hidden="true"
                                            />
                                        </span>
                                        <span>
                                            <small>Tài khoản ReOwn</small>
                                            <strong>{visibleUser.name}</strong>
                                        </span>
                                    </div>
                                    {[
                                        {
                                            label: "Tài khoản của tôi",
                                            href: "/account",
                                            Icon: UserRound,
                                        },
                                        {
                                            label: "Đơn mua",
                                            href: "/orders",
                                            Icon: ShoppingBag,
                                        },
                                        {
                                            label: "Tin nhắn",
                                            href: "/messages",
                                            Icon: MessageCircle,
                                        },
                                        {
                                            label: "Tin đăng của tôi",
                                            href: "/listings",
                                            Icon: Tag,
                                        },
                                        {
                                            label: "Đơn bán",
                                            href: "/sales",
                                            Icon: Package,
                                        },
                                    ].map(({ label, href, Icon }) => (
                                        <DropdownMenu.Item key={href} asChild>
                                            <Link href={href}>
                                                <Icon
                                                    size={18}
                                                    aria-hidden="true"
                                                />
                                                {label}
                                                {href === "/messages" &&
                                                    unread > 0 && (
                                                        <span className="unread-badge">
                                                            <span aria-hidden="true">
                                                                {unreadLabel(unread)}
                                                            </span>
                                                            <span className="sr-only">
                                                                {`, ${unreadDescription(unread)}`}
                                                            </span>
                                                        </span>
                                                    )}
                                            </Link>
                                        </DropdownMenu.Item>
                                    ))}
                                    <DropdownMenu.Separator className="header-account-menu__separator" />
                                    <DropdownMenu.Item
                                        className="header-account-menu__logout"
                                        disabled={loggingOut}
                                        onSelect={(event) => {
                                            event.preventDefault();
                                            void logout();
                                        }}
                                    >
                                        <LogOut size={18} aria-hidden="true" />
                                        {loggingOut
                                            ? "Đang đăng xuất…"
                                            : "Đăng xuất"}
                                    </DropdownMenu.Item>
                                    {logoutError && (
                                        <p
                                            className="header-account-menu__error"
                                            role="alert"
                                        >
                                            {logoutError}
                                        </p>
                                    )}
                                </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                    ) : (
                        <button
                            className="header-account"
                            type="button"
                            aria-label="Đăng nhập / Đăng ký"
                            onClick={() =>
                                user
                                    ? router.push("/account")
                                    : setAuthOpen(true)
                            }
                        >
                            <span className="account-icon">
                                <FigmaIcon name="user" />
                            </span>
                            <span>Đăng nhập / Đăng ký</span>
                        </button>
                    )}
                    <Link
                        className="header-sell"
                        href="/sell"
                        aria-label="Đăng bán"
                        onNavigate={(event) => {
                            event.preventDefault();
                            requireAuth(() => router.push("/sell"));
                        }}
                    >
                        <FigmaIcon name="plus" />
                        <span className="header-sell-label">Đăng bán</span>
                    </Link>
                </div>
            </div>
            <div className="header-discovery header-discovery--mobile">
                <nav
                    className="header-secondary"
                    aria-label="Danh mục và thông tin ReOwn"
                >
                    <div className="container header-secondary-inner">
                        <div className="header-community-links">
                            <Link
                                href="/team"
                                className="header-community-item"
                                aria-current={
                                    pathname === "/team" ? "page" : undefined
                                }
                            >
                                <span className="header-community-icon team">
                                    <Image
                                        src="/figma/assets/nav-team.svg"
                                        width={22}
                                        height={22}
                                        alt=""
                                        aria-hidden="true"
                                    />
                                </span>
                                <span>Đội Ngũ ReOwn</span>
                            </Link>
                            <Link
                                href="/help?topic=partnership"
                                className="header-community-item"
                            >
                                <span className="header-community-icon partnership">
                                    <Image
                                        src="/figma/assets/nav-partnership.svg"
                                        width={22}
                                        height={22}
                                        alt=""
                                        aria-hidden="true"
                                    />
                                </span>
                                <span>Liên hệ hợp tác</span>
                            </Link>
                        </div>
                    </div>
                </nav>
            </div>
            {menuTrigger && (
                <MobileMenu
                    links={navLinks}
                    unread={unread}
                    returnFocus={menuTrigger}
                    onClose={() => setMenuTrigger(null)}
                />
            )}
        </header>
    );
}
export function Footer() {
    const pathname = usePathname();
    const router = useRouter();
    const { persistenceError, requireAuth } = useMock();
    const full =
        ["/", "/browse", "/saved", "/team"].includes(pathname) ||
        pathname.startsWith("/products/");
    return (
        <footer className={`site-footer ${full ? "footer-full" : ""}`}>
            <div className="container">
                {full && (
                    <div className="footer-cta">
                        <div>
                            <p className="eyebrow">
                                Một vòng đời mới bắt đầu từ bạn
                            </p>
                            <h2>
                                Món đồ bạn không dùng,
                                <br />
                                có thể là món ai đó đang tìm.
                            </h2>
                        </div>
                        <Link
                            className="button primary"
                            href="/sell"
                            onNavigate={(event) => {
                                event.preventDefault();
                                requireAuth(() => router.push("/sell"));
                            }}
                        >
                            Đăng bán món đồ →
                        </Link>
                    </div>
                )}
                <div className="footer-grid">
                    <div className="footer-brand">
                        <Image
                            className="footer-logo"
                            src="/logo.png"
                            alt="ReOwn"
                            width={180}
                            height={60}
                        />
                        <p>
                            Nơi sinh viên tìm đồ vừa túi tiền
                            <br />
                            và trao lại những món còn giá trị.
                        </p>
                        <span className="brand-line" />
                    </div>
                    <div>
                        <h2>Khám phá</h2>
                        <ul>
                            <li>
                                <Link href="/browse?sort=new">
                                    Sản phẩm mới đăng
                                </Link>
                            </li>
                            <li>
                                <Link href="/browse?budget=500000">
                                    Tìm theo ngân sách
                                </Link>
                            </li>
                            <li>
                                <Link href="/#collections-heading">
                                    Bộ sưu tập cho bạn
                                </Link>
                            </li>
                        </ul>
                    </div>
                    <div>
                        <h2>Mua bán cùng ReOwn</h2>
                        <ul>
                            <li>
                                <Link href="/help?topic=buy">
                                    Hướng dẫn mua hàng
                                </Link>
                            </li>
                            <li>
                                <Link href="/help?topic=sell">
                                    Hướng dẫn đăng bán
                                </Link>
                            </li>
                            <li>
                                <Link href="/help?topic=installments">
                                    Trả sau 3 kỳ
                                </Link>
                            </li>
                            <li>
                                <Link href="/help?topic=safety">
                                    An toàn giao dịch
                                </Link>
                            </li>
                        </ul>
                    </div>
                    <div>
                        <h2>Hỗ trợ</h2>
                        <ul>
                            <li>
                                <Link href="/help">Trung tâm trợ giúp</Link>
                            </li>
                            <li>
                                <Link href="/help?topic=report">
                                    Báo cáo vi phạm
                                </Link>
                            </li>
                            <li>
                                <Link href="/help?topic=contact">
                                    Liên hệ hỗ trợ
                                </Link>
                            </li>
                            <li>
                                <Link
                                    href="/team"
                                    aria-current={
                                        pathname === "/team" ? "page" : undefined
                                    }
                                >
                                    Đội Ngũ ReOwn
                                </Link>
                            </li>
                            <li>
                                <Link href="/help?topic=partnership">
                                    Liên hệ hợp tác
                                </Link>
                            </li>
                        </ul>
                    </div>
                </div>
                <div className="footer-legal">
                    <span>© 2026 ReOwn. Đồ cũ, giá trị mới.</span>
                    <div>
                        <Link href="/help?topic=terms">Điều khoản sử dụng</Link>
                        <Link href="/help?topic=privacy">
                            Chính sách bảo mật
                        </Link>
                    </div>
                </div>
                {persistenceError && (
                    <p className="error" role="alert">
                        {persistenceError}
                    </p>
                )}
            </div>
        </footer>
    );
}
export function LiveRegion() {
    const { notice, savedToast, dismissSavedToast, undoSavedToast } = useMock();
    const reduce = useShouldReduceMotion();
    const { spring, transition, scale } = useMotionTokens();
    return (
        <>
            <div
                className="sr-only"
                role="status"
                aria-live="polite"
                aria-atomic="true"
            >
                {savedToast
                    ? `Đã lưu ${savedToast.name} vào mục yêu thích.`
                    : notice}
            </div>
            <AnimatePresence initial={false}>
                {savedToast && (
                    <motion.section
                        key={savedToast.id}
                        className="saved-toast"
                        aria-label="Đã lưu sản phẩm"
                        initial={{
                            opacity: 0,
                            scale: reduce ? 1 : scale.toast,
                        }}
                        animate={{
                            opacity: 1,
                            scale: 1,
                            transition: spring.toast,
                        }}
                        exit={{
                            opacity: 0,
                            scale: reduce ? 1 : scale.toast,
                            transition: transition.dismiss,
                        }}
                    >
                        <Image
                            className="saved-toast__image"
                            src={savedToast.image}
                            unoptimized={savedToast.image.startsWith("/api/")}
                            alt=""
                            width={56}
                            height={56}
                        />
                        <div className="saved-toast__copy">
                            <strong title={savedToast.name}>
                                {savedToast.name}
                            </strong>
                            <span>Đã lưu vào mục yêu thích</span>
                            <button
                                type="button"
                                className="saved-toast__undo"
                                onClick={undoSavedToast}
                            >
                                Hoàn tác
                            </button>
                        </div>
                        <button
                            type="button"
                            className="saved-toast__dismiss"
                            aria-label={`Đóng thông báo lưu ${savedToast.name}`}
                            onClick={dismissSavedToast}
                        >
                            <X size={18} aria-hidden="true" />
                        </button>
                    </motion.section>
                )}
            </AnimatePresence>
            <div
                className="notice-region"
                aria-hidden={notice ? undefined : true}
            >
                <AnimatePresence initial={false}>
                    {notice && (
                        <motion.div
                            key={notice}
                            className="live-region"
                            initial={{
                                opacity: 0,
                                scale: reduce ? 1 : scale.toast,
                            }}
                            animate={{
                                opacity: 1,
                                scale: 1,
                                transition: spring.toast,
                            }}
                            exit={{
                                opacity: 0,
                                scale: reduce ? 1 : scale.toast,
                                transition: transition.dismiss,
                            }}
                        >
                            {notice.startsWith("Đã") ? (
                                <CheckCircle2 aria-hidden="true" />
                            ) : (
                                <Info aria-hidden="true" />
                            )}
                            <span>{notice}</span>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </>
    );
}
