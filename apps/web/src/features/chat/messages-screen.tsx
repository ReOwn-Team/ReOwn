"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useAuth } from "@/lib/auth/provider";
import {
  chatError,
  listConversations,
  type ChatConversationItem,
} from "@/lib/chat/client";
import { useChatRealtime, type ChatEvent } from "@/lib/chat/realtime";
import { ChatPanel } from "./chat-panel";
import "./chat.css";

export function MessagesScreen() {
  return (
    <AuthGate title="Đăng nhập để xem tin nhắn">
      <Inbox />
    </AuthGate>
  );
}

function Inbox() {
  const router = useRouter();
  const params = useSearchParams();
  const selected = params.get("c");
  const viewerId = useAuth().user?.id;
  const [items, setItems] = useState<ChatConversationItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [event, setEvent] = useState<(ChatEvent & { seq: number }) | null>(null);
  const [pollTick, setPollTick] = useState(0);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const page = await listConversations();
      setItems(page.items);
      setNext(page.nextCursor);
      setState("ready");
    } catch (e) {
      setError(chatError(e));
      setState((current) => (current === "ready" ? current : "error"));
    }
  }, []);
  useEffect(() => {
    // Initial inbox load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const realtime = useChatRealtime(
    Boolean(viewerId),
    (incoming) => {
      seq.current += 1;
      setEvent({ ...incoming, seq: seq.current });
      void refresh();
    },
    () => {
      setPollTick((tick) => tick + 1);
      void refresh();
    },
  );

  async function loadMore() {
    if (!next) return;
    try {
      const page = await listConversations(next);
      setItems((current) => [
        ...current,
        ...page.items.filter((i) => !current.some((c) => c.id === i.id)),
      ]);
      setNext(page.nextCursor);
    } catch (e) {
      setError(chatError(e));
    }
  }
  const open = (id: string | null) =>
    router.replace(id ? `/messages?c=${id}` : "/messages");

  if (state === "loading") return <LoadingScreen variant="form" />;
  return (
    <div className="container page">
      <h1>Tin nhắn</h1>
      {realtime === "offline" && (
        <p className="error" role="status">
          Bạn đang ngoại tuyến. Tin nhắn sẽ cập nhật khi có mạng trở lại.
        </p>
      )}
      <div className="chat-layout" data-open={selected ? "true" : "false"}>
        <nav className="chat-list" aria-label="Danh sách hội thoại">
          {state === "error" ? (
            <div className="chat-empty" role="alert">
              <p>{error || "Không tải được hộp thư."}</p>
              <button className="button secondary" type="button" onClick={() => void refresh()}>
                Thử lại
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="chat-empty">
              <MessageCircle size={32} aria-hidden="true" />
              <strong>Chưa có tin nhắn nào</strong>
              <p>Mở một tin đăng rồi chọn &quot;Nhắn người bán&quot; để bắt đầu.</p>
            </div>
          ) : (
            <ul>
              {items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="chat-list-item"
                    aria-current={c.id === selected}
                    onClick={() => open(c.id)}
                  >
                    {c.product.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img className="chat-thumb" src={c.product.imageUrl} alt="" />
                    ) : (
                      <span className="chat-thumb" aria-hidden="true" />
                    )}
                    <span>
                      <strong>{c.counterpart.displayName}</strong>
                      <small>{c.product.title}</small>
                      <small>
                        {c.lastMessage
                          ? `${c.lastMessage.senderId === viewerId ? "Bạn: " : ""}${c.lastMessage.preview}`
                          : ""}
                      </small>
                    </span>
                    {c.unreadCount > 0 && (
                      <span className="chat-badge" aria-label={`${c.unreadCount} tin chưa đọc`}>
                        {c.unreadCount}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {next && (
            <button className="button ghost" type="button" onClick={loadMore}>
              Xem thêm
            </button>
          )}
        </nav>
        {selected ? (
          <ChatPanel
            key={selected}
            conversationId={selected}
            event={event}
            pollTick={pollTick}
            realtime={realtime}
            onBack={() => open(null)}
            onActivity={() => void refresh()}
          />
        ) : (
          <section className="chat-panel chat-empty">
            <MessageCircle size={36} aria-hidden="true" />
            <p>Chọn một hội thoại để bắt đầu.</p>
          </section>
        )}
      </div>
    </div>
  );
}
