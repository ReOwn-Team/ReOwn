"use client";
import { type ReactNode } from "react";

export function DemoNote({ children }: { children?: ReactNode }) {
  return (
    <p className="demo-note">
      {children ??
        "Thanh toán chưa được kích hoạt."}
    </p>
  );
}
