"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { ArrowLeft, Ban, Flag, ImagePlus, Send } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth/provider";
import { REPORT_REASONS } from "@/lib/moderation/client";
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_MESSAGE_LENGTH,
  blockConversation,
  chatError,
  getConversation,
  listMessages,
  markRead,
  reportConversation,
  sendImage,
  sendMessage,
  unblockConversation,
  type ChatConversationDetail,
  type ChatMessage,
} from "@/lib/chat/client";
import type { ChatEvent, RealtimeState } from "@/lib/chat/realtime";
import { requestUnreadRefresh } from "@/lib/chat/unread";

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const merge = (list: ChatMessage[], incoming: ChatMessage[]) => {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
};
const STATE_TEXT: Record<RealtimeState, string> = {
  connecting: "Đang kết nối…",
  live: "Trực tuyến",
  polling: "Tự làm mới định kỳ",
  offline: "Không có mạng",
};

export function ChatPanel({
  conversationId,
  event,
  pollTick,
  realtime,
  onBack,
  onActivity,
}: {
  conversationId: string;
  event: (ChatEvent & { seq: number }) | null;
  pollTick: number;
  realtime: RealtimeState;
  onBack: () => void;
  onActivity: () => void;
}) {
  const viewerId = useAuth().user?.id;
  const [detail, setDetail] = useState<ChatConversationDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [older, setOlder] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reporting, setReporting] = useState<{ messageId?: string } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef<string | null>(null);
  const read = useRef(onActivity);
  useEffect(() => {
    read.current = onActivity;
  });

  const acknowledge = useCallback(
    (list: ChatMessage[]) => {
      if (
        viewerId &&
        list.some((m) => m.senderId !== viewerId && !m.readAt)
      )
        markRead(conversationId)
          .then(() => {
            requestUnreadRefresh();
            read.current();
          })
          .catch(() => {});
    },
    [conversationId, viewerId],
  );

  const load = useCallback(async () => {
    setState("loading");
    setMessages([]);
    try {
      const [conversation, page] = await Promise.all([
        getConversation(conversationId),
        listMessages(conversationId),
      ]);
      const ordered = [...page.items].reverse();
      setDetail(conversation);
      setMessages(ordered);
      setOlder(page.nextCursor);
      setState("ready");
      acknowledge(ordered);
    } catch (e) {
      setNotice(chatError(e));
      setState("error");
    }
  }, [conversationId, acknowledge]);
  useEffect(() => {
    // Reload whenever another conversation is opened.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    latest.current = messages.at(-1)?.id ?? null;
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [messages]);

  // Polling fallback: fetch only what is newer than the last message we hold.
  useEffect(() => {
    if (state !== "ready" || pollTick === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const page = latest.current
          ? await listMessages(conversationId, { after: latest.current })
          : await listMessages(conversationId);
        if (cancelled) return;
        const items = latest.current ? page.items : [...page.items].reverse();
        if (items.length) {
          setMessages((current) => merge(current, items));
          acknowledge(items);
        }
        // Read receipts and block changes do not arrive as new messages.
        const [fresh, recent] = await Promise.all([
          getConversation(conversationId),
          listMessages(conversationId, { limit: 30 }),
        ]);
        if (cancelled) return;
        setDetail(fresh);
        setMessages((current) => merge(current, recent.items));
      } catch {
        /* keep the current view; the next tick retries */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollTick]);

  useEffect(() => {
    if (!event || event.conversationId !== conversationId) return;
    if (event.type === "message.created") {
      const message = event.message as ChatMessage;
      // Merging a pushed event into the list is exactly what this effect is for.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMessages((current) => merge(current, [message]));
      acknowledge([message]);
    } else if (event.type === "message.read") {
      const readerId = event.readerId as string;
      const readAt = event.readAt as string;
      setMessages((current) =>
        current.map((m) =>
          m.senderId !== readerId && !m.readAt ? { ...m, readAt } : m,
        ),
      );
    } else {
      getConversation(conversationId).then(setDetail).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);

  async function loadOlder() {
    if (!older) return;
    try {
      const page = await listMessages(conversationId, { cursor: older });
      setMessages((current) => merge(current, page.items));
      setOlder(page.nextCursor);
    } catch (e) {
      setNotice(chatError(e));
    }
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const sent = await sendMessage(conversationId, body);
      setMessages((current) => merge(current, [sent]));
      setText("");
      onActivity();
    } catch (err) {
      setNotice(chatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function pickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type))
      return setNotice("Chỉ gửi được ảnh JPEG, PNG hoặc WebP.");
    if (file.size > MAX_IMAGE_BYTES) return setNotice("Ảnh vượt quá 5 MB.");
    setBusy(true);
    setNotice("");
    try {
      const sent = await sendImage(conversationId, file, text.trim());
      setMessages((current) => merge(current, [sent]));
      setText("");
      onActivity();
    } catch (err) {
      setNotice(chatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleBlock() {
    if (!detail) return;
    if (!detail.blockedByMe && !window.confirm("Chặn người này? Hai bên sẽ không nhắn tin được nữa."))
      return;
    try {
      await (detail.blockedByMe
        ? unblockConversation(conversationId)
        : blockConversation(conversationId));
      setDetail(await getConversation(conversationId));
      onActivity();
    } catch (err) {
      setNotice(chatError(err));
    }
  }

  if (state === "loading")
    return (
      <section className="chat-panel" aria-busy="true" aria-label="Đang tải hội thoại">
        <p className="chat-empty" role="status">Đang tải hội thoại…</p>
      </section>
    );
  if (state === "error" || !detail)
    return (
      <section className="chat-panel">
        <div className="chat-empty" role="alert">
          <p>{notice || "Không tải được hội thoại."}</p>
          <button className="button secondary" type="button" onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      </section>
    );

  const blocked = detail.status === "blocked";
  return (
    <section className="chat-panel" aria-label={`Hội thoại với ${detail.counterpart.displayName}`}>
      <div className="chat-head">
        <div>
          <button className="button ghost chat-back" type="button" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden="true" /> Hộp thư
          </button>
          <h2>{detail.counterpart.displayName}</h2>
          <Link className="text-link" href={`/products/${detail.product.slug}`}>
            {detail.product.title}
          </Link>{" "}
          <span className="chat-status" role="status">{STATE_TEXT[realtime]}</span>
        </div>
        <div className="chat-head-actions">
          <button className="button ghost" type="button" onClick={() => setReporting({})}>
            <Flag size={16} aria-hidden="true" /> Báo cáo
          </button>
          {(!blocked || detail.blockedByMe) && (
            <button className="button ghost" type="button" onClick={toggleBlock}>
              <Ban size={16} aria-hidden="true" /> {detail.blockedByMe ? "Bỏ chặn" : "Chặn"}
            </button>
          )}
        </div>
      </div>
      <div className="chat-messages" role="log" aria-live="polite" aria-label="Tin nhắn">
        {older && (
          <button className="button ghost" type="button" onClick={loadOlder}>
            Xem tin cũ hơn
          </button>
        )}
        {messages.length === 0 && (
          <p className="chat-empty">Chưa có tin nhắn. Hãy gửi lời chào đầu tiên.</p>
        )}
        {messages.map((m) => {
          const mine = m.senderId === viewerId;
          return (
            <div key={m.id} className={`chat-bubble${mine ? " mine" : ""}`}>
              {m.images.map((image) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={image.url} src={image.url} alt="Ảnh đính kèm" loading="lazy" />
              ))}
              {m.body}
              {!mine && m.scamSignals.length > 0 && (
                <p className="chat-warning" role="note">
                  Cẩn thận: tin nhắn này có{" "}
                  {[
                    m.scamSignals.includes("external_link") && "liên kết ngoài",
                    m.scamSignals.includes("bank_account") && "số tài khoản",
                  ]
                    .filter(Boolean)
                    .join(" và ")}
                  . ReOwn chỉ hỗ trợ thanh toán tiền mặt khi gặp trực tiếp; đừng chuyển khoản trước.
                </p>
              )}
              <div className="chat-meta">
                <span>{time(m.createdAt)}</span>
                {mine && <span>{m.readAt ? "Đã xem" : "Đã gửi"}</span>}
                {!mine && (
                  <button type="button" onClick={() => setReporting({ messageId: m.id })}>
                    Báo cáo tin này
                  </button>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      {notice && (
        <p className="chat-notice error" role="alert">
          {notice}
        </p>
      )}
      {blocked ? (
        <p className="chat-notice" role="status">
          {detail.blockedByMe
            ? "Bạn đã chặn người này."
            : "Bạn không thể nhắn tin cho người này."}
        </p>
      ) : (
        <form className="chat-compose" onSubmit={submit}>
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            hidden
            aria-label="Chọn ảnh để gửi"
            onChange={pickImage}
          />
          <button
            className="button ghost"
            type="button"
            disabled={busy || realtime === "offline"}
            aria-label="Gửi ảnh"
            onClick={() => fileInput.current?.click()}
          >
            <ImagePlus size={18} aria-hidden="true" />
          </button>
          <textarea
            value={text}
            maxLength={MAX_MESSAGE_LENGTH}
            rows={1}
            aria-label="Nội dung tin nhắn"
            placeholder="Nhập tin nhắn…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) void submit(e);
            }}
          />
          <button
            className="button primary"
            type="submit"
            disabled={busy || !text.trim() || realtime === "offline"}
          >
            <Send size={16} aria-hidden="true" /> Gửi
          </button>
        </form>
      )}
      {reporting && (
        <ReportDialog
          conversationId={conversationId}
          messageId={reporting.messageId}
          onClose={() => setReporting(null)}
        />
      )}
    </section>
  );
}

function ReportDialog({
  conversationId,
  messageId,
  onClose,
}: {
  conversationId: string;
  messageId?: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("scam");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await reportConversation(conversationId, {
        reasonCode: reason,
        description,
        ...(messageId ? { messageId } : {}),
      });
      setDone(true);
    } catch (err) {
      setError(chatError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={messageId ? "Báo cáo tin nhắn" : "Báo cáo hội thoại"} onClose={onClose}>
      {done ? (
        <p role="status">Cảm ơn bạn. Đội ngũ ReOwn sẽ xem xét báo cáo.</p>
      ) : (
        <form className="stack" onSubmit={submit}>
          <label>
            Lý do
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              {REPORT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Chi tiết (tùy chọn)
            <textarea
              value={description}
              maxLength={500}
              rows={3}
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
  );
}
