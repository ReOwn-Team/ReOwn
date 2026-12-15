import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">Không tìm thấy trang</h1>
      <p>Trang bạn đang tìm không tồn tại hoặc đã được di chuyển.</p>
      <Link
        href="/"
        className="rounded-md border px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        Về trang chủ
      </Link>
    </main>
  );
}
