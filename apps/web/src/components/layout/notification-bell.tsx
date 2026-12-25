"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import {
    notificationDescription,
    notificationLabel,
    useUnreadNotificationCount,
} from "@/lib/notifications/unread";

/** Header bell: links to /notifications and shows the unread count. */
export function NotificationBell() {
    const unread = useUnreadNotificationCount(true);
    return (
        <Link
            href="/notifications"
            className="notification-bell"
            aria-label={
                unread > 0
                    ? `Thông báo, ${notificationDescription(unread)}`
                    : "Thông báo"
            }
        >
            <Bell size={20} strokeWidth={1.75} aria-hidden="true" />
            {unread > 0 && (
                <span className="unread-badge unread-badge--dot" aria-hidden="true">
                    {notificationLabel(unread)}
                </span>
            )}
        </Link>
    );
}
