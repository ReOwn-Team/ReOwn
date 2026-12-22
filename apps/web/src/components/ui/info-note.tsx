import { type ReactNode } from "react";

export function InfoNote({ children }: { children: ReactNode }) {
  return <p className="info-note">{children}</p>;
}
