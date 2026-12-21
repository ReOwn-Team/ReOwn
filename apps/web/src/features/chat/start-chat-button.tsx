"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { useAuth } from "@/lib/auth/provider";
import { useMock } from "@/mocks/store";
import { chatError, openConversation } from "@/lib/chat/client";

/**
 * "Nhắn người bán" (buyer, from a listing) or "Nhắn người mua" (seller, from an
 * order: pass `buyerId`). Opens or creates the conversation, then goes to the inbox.
 */
export function StartChatButton({
  productId,
  counterpartId,
  buyerId,
  label,
}: {
  productId: string;
  /** Seller id (buyer flow) or buyer id (seller flow); hides the button for oneself. */
  counterpartId?: string;
  buyerId?: string;
  label: string;
}) {
  const { user } = useAuth();
  const { setAuthOpen } = useMock();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (user && user.id === counterpartId) return null;
  async function start() {
    if (!user) return setAuthOpen(true);
    setBusy(true);
    setError("");
    try {
      const conversation = await openConversation({
        productId,
        ...(buyerId ? { buyerId } : {}),
      });
      router.push(`/messages?c=${conversation.id}`);
    } catch (e) {
      setError(chatError(e));
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button secondary"
        disabled={busy}
        onClick={start}
      >
        <MessageCircle size={16} aria-hidden="true" />{" "}
        {busy ? "Đang mở…" : label}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
