"use client";
import { useState, type FormEvent } from "react";
import { Ban, Flag } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth/provider";
import {
    REPORT_REASONS,
    blockUser,
    reportTarget,
    unblockUser,
    type ReportReason,
} from "@/lib/moderation/client";
import { markBlocked, useBlockedIds } from "@/lib/moderation/blocks";

const msg = (e: unknown) =>
    e instanceof Error ? e.message : "Không xử lý được yêu cầu.";

/** Report a live listing or user. Hidden for signed-out viewers and for one's own target. */
export function ReportButton({
    targetType,
    targetId,
    ownerId,
    label = "Báo cáo",
}: {
    targetType: "product" | "user";
    targetId: string;
    ownerId?: string;
    label?: string;
}) {
    const { user } = useAuth();
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState<ReportReason>("scam");
    const [description, setDescription] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState(false);
    if (!user || user.id === ownerId || user.id === targetId) return null;
    async function submit(event: FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await reportTarget({ targetType, targetId, reasonCode: reason, description });
            setDone(true);
        } catch (e) {
            setError(msg(e));
        } finally {
            setBusy(false);
        }
    }
    return (
        <>
            <button type="button" className="button ghost" onClick={() => setOpen(true)}>
                <Flag size={16} aria-hidden="true" /> {label}
            </button>
            {open && (
                <Dialog title="Gửi báo cáo" onClose={() => { setOpen(false); setDone(false); setError(""); }}>
                    {done ? (
                        <p role="status">Cảm ơn bạn. Đội ngũ ReOwn sẽ xem xét báo cáo.</p>
                    ) : (
                        <form className="stack" onSubmit={submit}>
                            <label>
                                Lý do
                                <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
                                    {REPORT_REASONS.map((r) => (
                                        <option key={r.value} value={r.value}>{r.label}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Chi tiết (tùy chọn)
                                <textarea
                                    value={description}
                                    maxLength={1000}
                                    rows={4}
                                    onChange={(e) => setDescription(e.target.value)}
                                />
                            </label>
                            {error && <p role="alert">{error}</p>}
                            <button className="button primary" type="submit" disabled={busy}>
                                {busy ? "Đang gửi…" : "Gửi báo cáo"}
                            </button>
                        </form>
                    )}
                </Dialog>
            )}
        </>
    );
}

/** Block / unblock a user. Local state only: the API is idempotent. */
export function BlockButton({ userId }: { userId: string }) {
    const { user } = useAuth();
    const blocked = useBlockedIds().has(userId);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    if (!user || user.id === userId) return null;
    async function toggle() {
        if (!blocked && !window.confirm("Chặn người dùng này?")) return;
        setBusy(true);
        setError("");
        try {
            await (blocked ? unblockUser(userId) : blockUser(userId));
            markBlocked(userId, !blocked);
        } catch (e) {
            setError(msg(e));
        } finally {
            setBusy(false);
        }
    }
    return (
        <>
            <button type="button" className="button ghost" disabled={busy} onClick={toggle}>
                <Ban size={16} aria-hidden="true" /> {blocked ? "Bỏ chặn" : "Chặn người dùng"}
            </button>
            {error && <span role="alert">{error}</span>}
        </>
    );
}
