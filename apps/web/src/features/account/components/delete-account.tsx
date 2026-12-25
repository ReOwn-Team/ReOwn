"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { deleteAccount } from "@/lib/account/client";
import { AuthError, errorMessage } from "@/lib/auth/errors";
import { authSession } from "@/lib/auth/session";
import { useMock } from "@/mocks/store";

export function DeleteAccount() {
    const { notify } = useMock();
    const [open, setOpen] = useState(false);
    const [password, setPassword] = useState("");
    const [agreed, setAgreed] = useState(false);
    const [errors, setErrors] = useState<{
        password?: string;
        agreed?: string;
    }>({});
    const [requestError, setRequestError] = useState("");
    const [busy, setBusy] = useState(false);
    const working = useRef(false);
    const passwordInput = useRef<HTMLInputElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const opened = useRef(false);

    useEffect(() => {
        if (open) passwordInput.current?.focus();
        else if (opened.current) trigger.current?.focus();
        opened.current = open;
    }, [open]);

    function cancel() {
        setOpen(false);
        setPassword("");
        setAgreed(false);
        setErrors({});
        setRequestError("");
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (working.current) return;
        const found: typeof errors = {};
        if (!password || password.length > 128)
            found.password = "Nhập mật khẩu hiện tại.";
        if (!agreed)
            found.agreed = "Đánh dấu vào ô xác nhận trước khi xoá.";
        setErrors(found);
        setRequestError("");
        if (found.password || found.agreed) {
            (
                event.currentTarget.elements.namedItem(
                    found.password ? "password" : "agreed",
                ) as HTMLElement
            )?.focus();
            return;
        }
        working.current = true;
        setBusy(true);
        try {
            await deleteAccount(password);
        } catch (error) {
            if (error instanceof AuthError && error.fields.currentPassword)
                setErrors({ password: error.fields.currentPassword });
            else setRequestError(errorMessage(error));
            working.current = false;
            setBusy(false);
            return;
        }
        notify("Tài khoản đã được xoá.");
        await authSession.signedOut();
    }

    return (
        <section
            className="panel stack"
            aria-labelledby="delete-title"
            aria-busy={busy}
        >
            <h2 id="delete-title">Xoá tài khoản</h2>
            <p>
                Xoá tài khoản là vĩnh viễn và không thể hoàn tác. Bạn không xoá
                được khi còn đơn hàng đang xử lý. Hãy tải dữ liệu trước nếu cần.
            </p>
            <ul className="stack small">
                <li>
                    Hồ sơ được ẩn danh, tin đăng bị gỡ; địa chỉ, mục yêu thích,
                    tìm kiếm đã lưu và thông báo bị xoá.
                </li>
                <li>
                    Đơn hàng và đánh giá đã có vẫn được giữ cho người giao dịch
                    với bạn.
                </li>
                <li>
                    Hồ sơ xác minh danh tính đã được duyệt được giữ 30 ngày rồi
                    mới xoá, hoặc lâu hơn nếu còn báo cáo chưa đóng.
                </li>
                <li>
                    Tin nhắn và ảnh là bằng chứng của một báo cáo được giữ đến
                    khi báo cáo đóng, rồi thêm 30 ngày.
                </li>
            </ul>
            {!open ? (
                <div>
                    <button
                        className="button danger"
                        type="button"
                        ref={trigger}
                        onClick={() => setOpen(true)}
                    >
                        Xoá tài khoản
                    </button>
                </div>
            ) : (
                <form className="stack" noValidate onSubmit={submit}>
                    <div className="field">
                        <label htmlFor="delete-password">
                            Mật khẩu hiện tại
                        </label>
                        <input
                            id="delete-password"
                            name="password"
                            type="password"
                            autoComplete="current-password"
                            required
                            ref={passwordInput}
                            value={password}
                            disabled={busy}
                            onChange={(event) =>
                                setPassword(event.target.value)
                            }
                            aria-invalid={!!errors.password}
                            aria-describedby={
                                errors.password
                                    ? "delete-password-error"
                                    : undefined
                            }
                        />
                        {errors.password && (
                            <p
                                className="error"
                                id="delete-password-error"
                                role="alert"
                            >
                                {errors.password}
                            </p>
                        )}
                    </div>
                    <div className="field">
                        <label>
                            <input
                                type="checkbox"
                                name="agreed"
                                checked={agreed}
                                disabled={busy}
                                onChange={(event) =>
                                    setAgreed(event.target.checked)
                                }
                                aria-invalid={!!errors.agreed}
                                aria-describedby={
                                    errors.agreed
                                        ? "delete-agreed-error"
                                        : undefined
                                }
                            />{" "}
                            Tôi hiểu tài khoản sẽ bị xoá vĩnh viễn.
                        </label>
                        {errors.agreed && (
                            <p
                                className="error"
                                id="delete-agreed-error"
                                role="alert"
                            >
                                {errors.agreed}
                            </p>
                        )}
                    </div>
                    {requestError && (
                        <p className="error" role="alert">
                            {requestError}
                        </p>
                    )}
                    <div className="action-row">
                        <button className="button danger" disabled={busy}>
                            {busy ? "Đang xoá…" : "Xoá vĩnh viễn"}
                        </button>
                        <button
                            className="button secondary"
                            type="button"
                            disabled={busy}
                            onClick={cancel}
                        >
                            Huỷ
                        </button>
                    </div>
                </form>
            )}
        </section>
    );
}
