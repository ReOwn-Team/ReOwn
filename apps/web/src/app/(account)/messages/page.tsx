import type { Metadata } from "next";
import { MessagesScreen } from "@/features/chat/messages-screen";

export const metadata: Metadata = { title: "Tin nhắn" };

export default function MessagesPage() {
  return <MessagesScreen />;
}
