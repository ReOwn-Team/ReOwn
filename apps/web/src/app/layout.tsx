import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ReOwn",
  description: "Đồ cũ, khởi đầu mới.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi">
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:bg-white focus:p-2 focus:text-black"
        >
          Bỏ qua để tới nội dung chính
        </a>
        {children}
      </body>
    </html>
  );
}
