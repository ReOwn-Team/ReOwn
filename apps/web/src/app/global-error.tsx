"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.5rem",
          textAlign: "center",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <title>Đã xảy ra lỗi</title>
        <main>
          <h1>Đã xảy ra lỗi nghiêm trọng</h1>
          <p role="alert">
            Ứng dụng gặp sự cố ngoài dự kiến. Vui lòng thử lại.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ padding: "0.5rem 1rem", font: "inherit" }}
          >
            Thử lại
          </button>
        </main>
      </body>
    </html>
  );
}
