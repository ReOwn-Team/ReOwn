"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { LoadingScreen } from "@/components/ui/loading-screen";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationError,
  safeHref,
  type NotificationItem,
} from "@/lib/notifications/client";
import { requestNotificationRefresh } from "@/lib/notifications/unread";
import "./notifications.css";

export function NotificationsScreen() {
  return (
    <AuthGate title="Đăng nhập để xem thông báo">
      <Center />
    </AuthGate>
  );
}

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });

function Center() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await listNotifications();
      setItems(page.items);
      setNext(page.nextCursor);
      setState("ready");
    } catch (e) {
      setError(notificationError(e));
      setState("error");
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function loadMore() {
    if (!next || busy) return;
    setBusy(true);
    try {
      const page = await listNotifications(next);
      setItems((current) => [
        ...current,
        ...page.items.filter((i) => !current.some((c) => c.id === i.id)),
      ]);
      setNext(page.nextCursor);
    } catch (e) {
      setError(notificationError(e));
    } finally {
      setBusy(false);
    }
  }

  async function read(id: string) {
    const now = new Date().toISOString();
    setItems((current) =>
      current.map((i) => (i.id === id && !i.readAt ? { ...i, readAt: now } : i)),
    );
    try {
      await markNotificationRead(id);
    } catch {
      /* the next poll restores the true state */
    }
    requestNotificationRefresh();
  }

  async function readAll() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await markAllNotificationsRead();
      const now = new Date().toISOString();
      setItems((current) => current.map((i) => ({ ...i, readAt: i.readAt ?? now })));
      requestNotificationRefresh();
    } catch (e) {
      setError(notificationError(e));
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return <LoadingScreen variant="form" />;
  const unread = items.filter((i) => !i.readAt).length;
  return (
    <div className="notification-page">
      <div className="notification-toolbar">
        <h1>Thông báo</h1>
        <button
          type="button"
          className="button secondary"
          disabled={busy || unread === 0}
          onClick={() => void readAll()}
        >
          Đánh dấu tất cả đã đọc
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state === "error" ? (
        <div className="notification-empty">
          <button className="button secondary" type="button" onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="notification-empty">
          <Bell size={32} aria-hidden="true" />
          <strong>Chưa có thông báo nào</strong>
          <p>Tin nhắn, đơn hàng, đánh giá và giá giảm sẽ hiện ở đây.</p>
        </div>
      ) : (
        <ul className="notification-list" aria-label="Danh sách thông báo">
          {items.map((item) => {
            const href = safeHref(item.payload.href);
            const content = (
              <>
                <strong>
                  {!item.readAt && <span className="sr-only">Chưa đọc: </span>}
                  {item.payload.title ?? "Thông báo"}
                </strong>
                {item.payload.body && <span>{item.payload.body}</span>}
              </>
            );
            return (
              <li
                key={item.id}
                className="notification-item"
                data-unread={item.readAt ? "false" : "true"}
              >
                <span className="notification-dot" aria-hidden="true" />
                {href ? (
                  <Link
                    href={href}
                    className="notification-main"
                    onClick={() => void read(item.id)}
                  >
                    {content}
                  </Link>
                ) : (
                  <div className="notification-main">{content}</div>
                )}
                <time dateTime={item.createdAt}>{formatTime(item.createdAt)}</time>
              </li>
            );
          })}
        </ul>
      )}
      {next && (
        <button
          type="button"
          className="button secondary notification-more"
          disabled={busy}
          onClick={() => void loadMore()}
        >
          Xem thêm
        </button>
      )}
    </div>
  );
}
