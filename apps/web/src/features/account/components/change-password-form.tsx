"use client";
import { useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { AuthError, errorMessage } from "@/lib/auth/errors";
import { authSession } from "@/lib/auth/session";

export function ChangePasswordForm() {
    const [current, setCurrent] = useState("");
    const [next, setNext] = useState("");
    const [confirm, setConfirm] = useState("");
    const [show, setShow] = useState(false);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [requestError, setRequestError] = useState("");
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);
    const working = useRef(false);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (working.current) return;
        const found: Record<string, string> = {};
        if (!current || current.length > 128)
            found.currentPassword = "Nhập mật khẩu hiện tại.";
        if (next.length < 12 || next.length > 128)
            found.newPassword = "Mật khẩu mới cần từ 12 đến 128 ký tự.";
        else if (next === current)
            found.newPassword = "Mật khẩu mới phải khác mật khẩu hiện tại.";
        else if (confirm !== next)
            found.confirm = "Mật khẩu nhập lại chưa khớp.";
        setErrors(found);
        setRequestError("");
        setDone(false);
        const first = Object.keys(found)[0];
        if (first) {
            (
                event.currentTarget.elements.namedItem(first) as HTMLElement
            )?.focus();
            return;
        }
        working.current = true;
        setBusy(true);
        try {
            await authSession.changePassword({
                currentPassword: current,
                newPassword: next,
            });
            setCurrent("");
            setNext("");
            setConfirm("");
            setDone(true);
        } catch (error) {
            const fields = error instanceof AuthError ? error.fields : {};
            setErrors(fields);
            setRequestError(Object.keys(fields).length ? "" : errorMessage(error));
        } finally {
            working.current = false;
            setBusy(false);
        }
    }
    const field = (
        key: "currentPassword" | "newPassword" | "confirm",
        label: string,
        value: string,
        set: (value: string) => void,
        autoComplete: string,
        hint?: string,
    ) => (
        <div className="field">
            <label htmlFor={`pw-${key}`}>{label}</label>
            <input
                id={`pw-${key}`}
                name={key}
                type={show ? "text" : "password"}
                autoComplete={autoComplete}
                required
                value={value}
                disabled={busy}
                onChange={(event) => set(event.target.value)}
                aria-invalid={!!errors[key]}
                aria-describedby={
                    [errors[key] && `pw-${key}-error`, hint && `pw-${key}-hint`]
                        .filter(Boolean)
                        .join(" ") || undefined
                }
            />
            {errors[key] && (
                <p className="error" id={`pw-${key}-error`} role="alert">
                    {errors[key]}
                </p>
            )}
            {hint && (
                <p className="small muted" id={`pw-${key}-hint`}>
                    {hint}
                </p>
            )}
        </div>
    );
    return (
        <section
            className="panel stack"
            aria-labelledby="pw-title"
            aria-busy={busy}
        >
            <h2 id="pw-title">Đổi mật khẩu</h2>
            <p>
                Sau khi đổi, các thiết bị khác sẽ bị đăng xuất. Thiết bị này vẫn
                giữ đăng nhập.
            </p>
            <form className="stack" noValidate onSubmit={submit}>
                {field(
                    "currentPassword",
                    "Mật khẩu hiện tại",
                    current,
                    setCurrent,
                    "current-password",
                )}
                {field(
                    "newPassword",
                    "Mật khẩu mới",
                    next,
                    setNext,
                    "new-password",
                    "Từ 12 đến 128 ký tự.",
                )}
                {field(
                    "confirm",
                    "Nhập lại mật khẩu mới",
                    confirm,
                    setConfirm,
                    "new-password",
                )}
                <button
                    className="button secondary"
                    type="button"
                    aria-pressed={show}
                    onClick={() => setShow(!show)}
                >
                    {show ? (
                        <EyeOff size={17} aria-hidden="true" />
                    ) : (
                        <Eye size={17} aria-hidden="true" />
                    )}{" "}
                    {show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                </button>
                <div aria-live="polite">
                    {requestError && (
                        <p className="error" role="alert">
                            {requestError}
                        </p>
                    )}
                    {done && (
                        <p className="small" role="status">
                            Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất
                            và bạn sẽ nhận email thông báo.
                        </p>
                    )}
                </div>
                <div>
                    <button className="button primary" disabled={busy}>
                        {busy ? "Đang đổi…" : "Đổi mật khẩu"}
                    </button>
                </div>
            </form>
        </section>
    );
}
