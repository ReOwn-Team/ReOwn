"use client";
import { listProducts } from "@/lib/products/client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
    type Dispatch,
    type SetStateAction,
} from "react";
import {
    emptyDraft,
    initialListings,
    initialOrders,
    initialSales,
    products,
    type Address,
    type Listing,
    type ListingDraft,
    type MockOrder,
    type Product,
} from "./data";
import { useAuth } from "@/lib/auth/provider";
import { authSession } from "@/lib/auth/session";
import type { UserProfile } from "@reown/api-contract";
type AppUser = UserProfile & { name: string };
const appUser = (user: UserProfile | null): AppUser | null =>
    user ? { ...user, name: user.displayName } : null;
import { readDemo, writeDemo, type DemoState } from "./persistence";
import { useFavorites } from "@/lib/favorites/store";
import { useAddresses } from "@/lib/addresses/store";
import { toDisplayAddress } from "@/lib/addresses/client";
import { ApiRequestError } from "@/lib/api/json-request";

function seed(): DemoState {
    return structuredClone({
        viewed: [],
        orders: initialOrders,
        listings: initialListings,
        sales: initialSales,
        draft: emptyDraft,
        editDrafts: {},
    });
}
type Setter<T> = Dispatch<SetStateAction<T>>;
type SavedProductToast = { id: string; name: string; image: string };
type MockStore = DemoState & {
    /** Saved listing ids, synced with the server (empty when signed out). */
    saved: string[];
    savedLoaded: boolean;
    /** Saved delivery addresses from the API, in checkout display form. */
    addresses: Address[];
    ready: boolean;
    persistenceError: string;
    catalog: Product[];
    user: AppUser | null;
    setOrders: Setter<MockOrder[]>;
    setListings: Setter<Listing[]>;
    setSales: Setter<MockOrder[]>;
    setDraft: Setter<ListingDraft>;
    setEditDrafts: Setter<Record<string, ListingDraft>>;
    toggleSaved: (id: string) => void;
    dismissSavedToast: () => void;
    undoSavedToast: () => void;
    savedToast: SavedProductToast | null;
    markViewed: (id: string) => void;
    notice: string;
    notify: (message: string) => void;
    authOpen: boolean;
    setAuthOpen: (open: boolean) => void;
    requireAuth: (action: (user: AppUser) => void) => void;
    finishAuth: () => void;
    resetDemo: () => Promise<void>;
    flush: () => Promise<void>;
};
const Context = createContext<MockStore | null>(null);
export function MockProvider({ children }: { children: ReactNode }) {
    const auth = useAuth();
    const user = appUser(auth.user);
    const favorites = useFavorites(user?.id ?? null);
    const addressBook = useAddresses(user?.id ?? null);
    const [publicListings, setPublicListings] = useState<Listing[]>([]);
    useEffect(() => {
        let active = true;
        function refresh() {
            void listProducts()
                .then((items) => {
                    if (active) setPublicListings(items);
                })
                .catch(() => {});
        }
        refresh();
        window.addEventListener("reown-products-changed", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            active = false;
            window.removeEventListener("reown-products-changed", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, []);
    const [state, setState] = useState<DemoState>(seed);
    const [ready, setReady] = useState(false);
    const [notice, setNotice] = useState("");
    const [savedToast, setSavedToast] = useState<SavedProductToast | null>(
        null,
    );
    const [persistenceError, setPersistenceError] = useState("");
    const [authOpen, setAuthOpenState] = useState(false);
    const pending = useRef<((user: AppUser) => void) | null>(null);
    const queue = useRef<Promise<void>>(Promise.resolve());
    const latest = useRef(state);
    useEffect(() => {
        let active = true;
        readDemo()
            .then((saved) => {
                if (active && saved) setState({ ...seed(), ...saved });
            })
            .catch(() => {
                if (active)
                    setPersistenceError(
                        "Không thể mở bộ nhớ trình duyệt. Thay đổi sẽ chỉ giữ trong phiên này.",
                    );
            })
            .finally(() => {
                if (active) setReady(true);
            });
        return () => {
            active = false;
        };
    }, []);
    useEffect(() => {
        latest.current = state;
        if (!ready) return;
        queue.current = queue.current
            .catch(() => {})
            .then(() => writeDemo(state))
            .catch(() =>
                setPersistenceError(
                    "Không thể lưu thay đổi trên thiết bị. Hãy thử lại.",
                ),
            );
    }, [state, ready]);
    const notify = useCallback((message: string) => setNotice(message), []);
    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(""), 4500);
        return () => clearTimeout(timer);
    }, [notice]);
    useEffect(() => {
        if (!savedToast) return;
        const timer = setTimeout(() => setSavedToast(null), 6000);
        return () => clearTimeout(timer);
    }, [savedToast]);
    function setter<K extends keyof DemoState>(key: K): Setter<DemoState[K]> {
        return (value) =>
            setState((current) => ({
                ...current,
                [key]:
                    typeof value === "function"
                        ? (value as (previous: DemoState[K]) => DemoState[K])(
                              current[key],
                          )
                        : value,
            }));
    }
    const markViewed = useCallback(
        (id: string) =>
            setState((current) =>
                current.viewed[0] === id
                    ? current
                    : {
                          ...current,
                          viewed: [
                              id,
                              ...current.viewed.filter((value) => value !== id),
                          ].slice(0, 50),
                      },
            ),
        [],
    );
    function requireAuth(action: (user: AppUser) => void) {
        const continueAction = () => {
            const currentUser = appUser(authSession.getSnapshot().user);
            if (currentUser) action(currentUser);
            else {
                pending.current = action;
                setAuthOpenState(true);
            }
        };
        if (authSession.getSnapshot().status === "checking") {
            notify("Đang khôi phục phiên…");
            void authSession.start().then(continueAction);
        } else continueAction();
    }
    function setAuthOpen(open: boolean) {
        if (!open) pending.current = null;
        setAuthOpenState(open);
    }
    function finishAuth() {
        const currentUser = appUser(authSession.getSnapshot().user);
        if (!currentUser) return;
        setAuthOpenState(false);
        const action = pending.current;
        pending.current = null;
        action?.(currentUser);
        notify("Đã đăng nhập.");
    }
    function toggleSaved(id: string) {
        requireAuth(() => {
            const isSaved = favorites.ids.includes(id);
            favorites
                .setSaved(id, !isSaved)
                .then(() => {
                    if (isSaved) {
                        setSavedToast(null);
                        return;
                    }
                    const product = catalog.find((item) => item.id === id);
                    if (product)
                        setSavedToast({
                            id: product.id,
                            name: product.name,
                            image: product.image,
                        });
                    else notify("Đã lưu sản phẩm.");
                })
                .catch((error) =>
                    notify(
                        error instanceof ApiRequestError
                            ? error.message
                            : "Không thể cập nhật mục yêu thích.",
                    ),
                );
        });
    }
    const dismissSavedToast = useCallback(() => setSavedToast(null), []);
    const undoSavedToast = useCallback(() => {
        if (!savedToast) return;
        favorites
            .setSaved(savedToast.id, false)
            .catch(() => notify("Không thể bỏ lưu sản phẩm."));
        setSavedToast(null);
    }, [savedToast, favorites, notify]);
    async function resetDemo() {
        pending.current = null;
        setAuthOpenState(false);
        const initial = seed();
        setState(initial);
        await queue.current;
        await writeDemo(initial);
        setPersistenceError("");
        notify("Đã đặt lại dữ liệu.");
    }
    const completed = new Set(
        state.orders
            .filter((order) => order.status === "Hoàn tất" && order.product)
            .map((order) => order.productId),
    );
    const catalog = [
        ...publicListings,
        ...products,
        ...state.listings
            .filter((item) => item.status !== "Đã ẩn")
            .map((item) => ({ ...item, sold: item.status === "Đã bán" })),
    ].map((item) => (completed.has(item.id) ? { ...item, sold: true } : item));
    return (
        <Context.Provider
            value={{
                ...state,
                catalog,
                ready,
                persistenceError,
                user,
                saved: user ? [...favorites.ids] : [],
                savedLoaded: favorites.loaded,
                addresses: addressBook.addresses.map(toDisplayAddress),
                setOrders: setter("orders"),
                setListings: setter("listings"),
                setSales: setter("sales"),
                setDraft: setter("draft"),
                setEditDrafts: setter("editDrafts"),
                toggleSaved,
                dismissSavedToast,
                undoSavedToast,
                savedToast,
                markViewed,
                notify,
                notice,
                authOpen,
                setAuthOpen,
                requireAuth,
                finishAuth,
                resetDemo,
                flush: async () => {
                    await queue.current;
                    await writeDemo(latest.current);
                },
            }}
        >
            {children}
        </Context.Provider>
    );
}
export function useMock() {
    const value = useContext(Context);
    if (!value) throw new Error("useMock requires MockProvider");
    return value;
}
