"use client";

import { useEffect } from "react";

export default function Error({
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
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">Đã xảy ra lỗi</h1>
      <p role="alert">
        Rất tiếc, có sự cố khi tải trang này. Vui lòng thử lại.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="rounded-md border px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        Thử lại
      </button>
    </main>
  );
}
