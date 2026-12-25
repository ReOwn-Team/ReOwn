"use client";
import { useState } from "react";
import { unlockProduct } from "@/lib/moderation/client";

/** Shows that moderators locked a listing and lets an admin lift the lock. */
export function ModerationLock({
    productId,
    lockedAt,
}: {
    productId: string;
    lockedAt: string;
}) {
    const [state, setState] = useState<"locked" | "busy" | "unlocked">("locked");
    const [error, setError] = useState("");
    async function unlock() {
        setState("busy");
        setError("");
        try {
            await unlockProduct(productId);
            setState("unlocked");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Không mở khóa được.");
            setState("locked");
        }
    }
    if (state === "unlocked")
        return <p role="status">Đã mở khóa tin. Người bán tự quyết định hiển thị lại.</p>;
    return (
        <div role="group" aria-label="Khóa kiểm duyệt">
            <p>
                Tin đang bị khóa từ{" "}
                <time dateTime={lockedAt}>{new Date(lockedAt).toLocaleString("vi-VN")}</time>.
                Người bán không thể tự hiển thị lại.
            </p>
            <button type="button" className="button" disabled={state === "busy"} onClick={unlock}>
                {state === "busy" ? "Đang mở khóa…" : "Mở khóa tin"}
            </button>
            {error && <p role="alert">{error}</p>}
        </div>
    );
}
