"use client";
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";
import type { Address } from "./data";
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
    return { viewed: [] };
}
type SavedProductToast = { id: string; name: string; image: string };
type MockStore = DemoState & {
    /** Saved listing ids, synced with the server (empty when signed out). */
    saved: string[];
    savedLoaded: boolean;
    /** Saved delivery addresses from the API, in checkout display form. */
    addresses: Address[];
    ready: boolean;
    persistenceError: string;
    user: AppUser | null;
    toggleSaved: (id: string, preview?: { name: string; image: string }) => void;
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
    flush: () => Promise<void>;
};
const Context = createContext<MockStore | null>(null);
export function MockProvider({ children }: { children: ReactNode }) {
    const auth = useAuth();
    const user = appUser(auth.user);
    const favorites = useFavorites(user?.id ?? null);
    const addressBook = useAddresses(user?.id ?? null);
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
    function toggleSaved(id: string, preview?: { name: string; image: string }) {
        requireAuth(() => {
            const isSaved = favorites.ids.includes(id);
            favorites
                .setSaved(id, !isSaved)
                .then(() => {
                    if (isSaved) {
                        setSavedToast(null);
                        return;
                    }
                    if (preview) setSavedToast({ id, ...preview });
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
    return (
        <Context.Provider
            value={{
                ...state,
                ready,
                persistenceError,
                user,
                saved: user ? [...favorites.ids] : [],
                savedLoaded: favorites.loaded,
                addresses: addressBook.addresses.map(toDisplayAddress),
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
