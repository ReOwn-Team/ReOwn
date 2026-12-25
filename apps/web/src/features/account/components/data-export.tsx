"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { exportAccountData } from "@/lib/account/client";
import { errorMessage } from "@/lib/auth/errors";

export function DataExport() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState<{ truncated: boolean } | null>(null);

    async function download() {
        setBusy(true);
        setError("");
        setResult(null);
        try {
            const { file, truncated } = await exportAccountData();
            const url = URL.createObjectURL(file);
            const link = document.createElement("a");
            link.href = url;
            link.download = "reown-data.json";
            link.click();
            // Revoking at once can cancel the download in some browsers.
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
            setResult({ truncated });
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(false);
        }
    }

    return (
        <section
            className="panel stack"
            aria-labelledby="export-title"
            aria-busy={busy}
        >
            <h2 id="export-title">Tải dữ liệu của bạn</h2>
            <p>
                Nhận một tệp JSON gồm hồ sơ, địa chỉ, tin đăng, đơn hàng, đánh
                giá, tin nhắn bạn đã gửi và các dữ liệu khác gắn với tài khoản.
                Tệp có thông tin cá nhân, hãy lưu ở nơi an toàn.
            </p>
            <div aria-live="polite">
                {error && (
                    <p className="error" role="alert">
                        {error}
                    </p>
                )}
                {result && (
                    <p className="small" role="status">
                        Đã tạo tệp reown-data.json.
                        {result.truncated &&
                            " Tệp chưa đầy đủ: một số mục vượt giới hạn mỗi lần tải nên chỉ gồm một phần dữ liệu. Hãy liên hệ ReOwn nếu bạn cần toàn bộ."}
                    </p>
                )}
            </div>
            <div>
                <button
                    className="button secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => void download()}
                >
                    <Download size={17} aria-hidden="true" />{" "}
                    {busy ? "Đang chuẩn bị…" : "Tải dữ liệu"}
                </button>
            </div>
        </section>
    );
}
