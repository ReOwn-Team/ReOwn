"use client";
import {
    useEffect,
    useRef,
    useState,
    type FormEvent,
    type RefObject,
} from "react";
import { Eye, EyeOff, MailCheck } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Hcaptcha } from "@/features/auth/components/hcaptcha";
import { AuthError, errorMessage } from "@/lib/auth/errors";
import type { OtpChallenge } from "@/lib/auth/profile";
import { authSession } from "@/lib/auth/session";

type Step = "request" | "reset" | "done";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function seconds(until: number) {
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

/**
 * "Quên mật khẩu" -> "Đặt lại mật khẩu" inside the auth dialog. The wording
 * never states whether the email has an account (the API answers identically).
 */
export function ForgotPasswordPanel({ onBack }: { onBack: () => void }) {
    const [step, setStep] = useState<Step>("request");
    const [email, setEmail] = useState("");
    const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [show, setShow] = useState(false);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [requestError, setRequestError] = useState("");
    const [busy, setBusy] = useState<"send" | "reset" | "resend" | null>(null);
    const [captcha, setCaptcha] = useState(false);
    const [cooldown, setCooldown] = useState(0);
    const [resendAt, setResendAt] = useState(0);
    const [expiresAt, setExpiresAt] = useState(0);
    const [, tick] = useState(0);
    const heading = useRef<HTMLHeadingElement>(null);
    const working = useRef(false);

    useEffect(() => {
        heading.current?.focus();
    }, [step]);
    useEffect(() => {
        if (step !== "reset") return;
        const timer = setInterval(() => tick((value) => value + 1), 1000);
        return () => clearInterval(timer);
    }, [step]);
    useEffect(() => {
        if (!cooldown) return;
        const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);

    const remaining = seconds(expiresAt);
    const resendIn = seconds(resendAt);
    const expired = step === "reset" && remaining === 0;

    function accept(value: OtpChallenge) {
        setChallenge(value);
        setCode("");
        setResendAt(Date.now() + value.resendAfter * 1000);
        setExpiresAt(Date.now() + value.expiresIn * 1000);
    }
    function fail(error: unknown) {
        if (error instanceof AuthError) {
            setErrors(error.fields);
            if (error.retryAfter) setCooldown(error.retryAfter);
        }
        setRequestError(errorMessage(error));
    }

    function request(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || captcha || cooldown > 0) return;
        setRequestError("");
        if (!emailPattern.test(email.trim()) || email.trim().length > 254) {
            setErrors({ email: "Nhập email hợp lệ, tối đa 254 ký tự." });
            document.getElementById("forgot-email")?.focus();
            return;
        }
        setErrors({});
        setCaptcha(true);
    }
    async function sendRequest(token: string) {
        if (working.current) return;
        working.current = true;
        setCaptcha(false);
        setBusy("send");
        try {
            accept(
                await authSession.forgotPassword(
                    email.trim().toLowerCase(),
                    token,
                ),
            );
            setStep("reset");
        } catch (error) {
            fail(error);
        } finally {
            working.current = false;
            setBusy(null);
        }
    }
    async function reset(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!challenge || busy || expired || cooldown > 0) return;
        const next: Record<string, string> = {};
        if (!/^\d{6}$/.test(code)) next.code = "Nhập đủ mã gồm 6 chữ số.";
        if (password.length < 12 || password.length > 128)
            next.password = "Mật khẩu cần từ 12 đến 128 ký tự.";
        else if (confirm !== password)
            next.confirm = "Mật khẩu nhập lại chưa khớp.";
        setErrors(next);
        setRequestError("");
        const first = Object.keys(next)[0];
        if (first) {
            document
                .getElementById(
                    first === "code"
                        ? "forgot-code"
                        : first === "password"
                          ? "forgot-password"
                          : "forgot-confirm",
                )
                ?.focus();
            return;
        }
        setBusy("reset");
        try {
            await authSession.resetPassword({
                challengeId: challenge.challengeId,
                code,
                newPassword: password,
            });
            setPassword("");
            setConfirm("");
            setCode("");
            setStep("done");
        } catch (error) {
            fail(error);
        } finally {
            setBusy(null);
        }
    }
    async function resend() {
        if (!challenge || busy || resendIn > 0) return;
        setBusy("resend");
        setRequestError("");
        try {
            accept(await authSession.resendOtp(challenge.challengeId));
        } catch (error) {
            if (error instanceof AuthError && error.retryAfter)
                setResendAt(Date.now() + error.retryAfter * 1000);
            setRequestError(errorMessage(error));
        } finally {
            setBusy(null);
        }
    }
    function again() {
        setStep("request");
        setChallenge(null);
        setCode("");
        setPassword("");
        setConfirm("");
        setErrors({});
        setRequestError("");
    }
    const error = (key: string, id: string) =>
        errors[key] ? (
            <p className="error" id={id} role="alert">
                {errors[key]}
            </p>
        ) : null;
    const head = (
        title: string,
        text: string,
        ref: RefObject<HTMLHeadingElement | null> = heading,
    ) => (
        <header className="auth-heading">
            <h2 ref={ref} tabIndex={-1}>
                {title}
            </h2>
            <p>{text}</p>
        </header>
    );

    return (
        <>
            {step === "request" && (
                <>
                    {head(
                        "Quên mật khẩu?",
                        "Nhập email đăng nhập. Chúng tôi sẽ gửi mã xác nhận để bạn đặt mật khẩu mới.",
                    )}
                    <form
                        className="stack"
                        noValidate
                        onSubmit={request}
                        aria-busy={busy !== null}
                    >
                        <div className="field">
                            <label htmlFor="forgot-email">Email</label>
                            <input
                                id="forgot-email"
                                name="email"
                                type="email"
                                autoComplete="email"
                                required
                                value={email}
                                disabled={busy !== null || captcha}
                                onChange={(event) => setEmail(event.target.value)}
                                placeholder="ban@example.com"
                                aria-invalid={!!errors.email}
                                aria-describedby={
                                    errors.email ? "forgot-email-error" : undefined
                                }
                            />
                            {error("email", "forgot-email-error")}
                        </div>
                        {requestError && (
                            <p className="error" role="alert">
                                {requestError}
                            </p>
                        )}
                        <button
                            className="button primary full"
                            type="submit"
                            disabled={busy !== null || captcha || cooldown > 0}
                        >
                            {captcha
                                ? "Hoàn tất xác minh hCaptcha"
                                : cooldown > 0
                                  ? `Thử lại sau ${cooldown}s`
                                  : busy === "send"
                                    ? "Đang gửi mã…"
                                    : "Gửi mã xác nhận"}
                        </button>
                        <button
                            className="button secondary"
                            type="button"
                            disabled={busy !== null}
                            onClick={onBack}
                        >
                            Quay lại đăng nhập
                        </button>
                    </form>
                </>
            )}
            {step === "reset" && challenge && (
                <>
                    <header className="otp-hero">
                        <span className="otp-symbol" aria-hidden="true">
                            <MailCheck size={24} strokeWidth={1.7} />
                        </span>
                        <h2 ref={heading} tabIndex={-1}>
                            Đặt lại mật khẩu
                        </h2>
                        <p>
                            Nếu email <strong>{challenge.emailHint}</strong> có
                            tài khoản, một mã 6 chữ số đã được gửi đến đó. Nhập
                            mã và mật khẩu mới bên dưới.
                        </p>
                    </header>
                    <form
                        className="stack"
                        noValidate
                        onSubmit={reset}
                        aria-busy={busy !== null}
                    >
                        <div className="field">
                            <label htmlFor="forgot-code">Mã xác nhận</label>
                            <input
                                id="forgot-code"
                                name="code"
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                autoCapitalize="off"
                                autoCorrect="off"
                                spellCheck={false}
                                maxLength={6}
                                required
                                value={code}
                                disabled={busy !== null || expired}
                                onChange={(event) => {
                                    setCode(
                                        event.target.value
                                            .replace(/\D/g, "")
                                            .slice(0, 6),
                                    );
                                    if (requestError) setRequestError("");
                                }}
                                aria-invalid={!!errors.code}
                                aria-describedby={
                                    [
                                        errors.code && "forgot-code-error",
                                        "forgot-expiry",
                                    ]
                                        .filter(Boolean)
                                        .join(" ")
                                }
                            />
                            {error("code", "forgot-code-error")}
                            <p
                                className="small muted"
                                id="forgot-expiry"
                                role={expired ? "alert" : undefined}
                            >
                                {expired
                                    ? "Mã đã hết hạn. Gửi lại mã hoặc quay lại để yêu cầu mã mới."
                                    : `Mã còn hiệu lực ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}.`}
                            </p>
                        </div>
                        <div className="field">
                            <label htmlFor="forgot-password">Mật khẩu mới</label>
                            <div className="password-control">
                                <input
                                    id="forgot-password"
                                    name="newPassword"
                                    type={show ? "text" : "password"}
                                    autoComplete="new-password"
                                    required
                                    value={password}
                                    disabled={busy !== null || expired}
                                    onChange={(event) =>
                                        setPassword(event.target.value)
                                    }
                                    aria-invalid={
                                        !!errors.password || !!errors.newPassword
                                    }
                                    aria-describedby={
                                        [
                                            (errors.password ||
                                                errors.newPassword) &&
                                                "forgot-password-error",
                                            "forgot-password-hint",
                                        ]
                                            .filter(Boolean)
                                            .join(" ")
                                    }
                                />
                                <button
                                    type="button"
                                    aria-label={
                                        show ? "Ẩn mật khẩu" : "Hiện mật khẩu"
                                    }
                                    aria-pressed={show}
                                    onClick={() => setShow(!show)}
                                >
                                    {show ? (
                                        <EyeOff size={19} />
                                    ) : (
                                        <Eye size={19} />
                                    )}
                                </button>
                            </div>
                            {errors.password || errors.newPassword ? (
                                <p
                                    className="error"
                                    id="forgot-password-error"
                                    role="alert"
                                >
                                    {errors.password ?? errors.newPassword}
                                </p>
                            ) : null}
                            <p className="small muted" id="forgot-password-hint">
                                Từ 12 đến 128 ký tự.
                            </p>
                        </div>
                        <div className="field">
                            <label htmlFor="forgot-confirm">
                                Nhập lại mật khẩu mới
                            </label>
                            <input
                                id="forgot-confirm"
                                name="confirm"
                                type={show ? "text" : "password"}
                                autoComplete="new-password"
                                required
                                value={confirm}
                                disabled={busy !== null || expired}
                                onChange={(event) => setConfirm(event.target.value)}
                                aria-invalid={!!errors.confirm}
                                aria-describedby={
                                    errors.confirm
                                        ? "forgot-confirm-error"
                                        : undefined
                                }
                            />
                            {error("confirm", "forgot-confirm-error")}
                        </div>
                        {requestError && (
                            <p className="error" role="alert">
                                {requestError}
                            </p>
                        )}
                        <button
                            className="button primary full"
                            type="submit"
                            disabled={busy !== null || expired || cooldown > 0}
                        >
                            {busy === "reset"
                                ? "Đang đặt lại…"
                                : cooldown > 0
                                  ? `Thử lại sau ${cooldown}s`
                                  : "Đặt lại mật khẩu"}
                        </button>
                        <div className="otp-actions">
                            <button
                                type="button"
                                className="text-link"
                                disabled={busy !== null || resendIn > 0}
                                onClick={() => {
                                    void resend();
                                }}
                            >
                                {busy === "resend"
                                    ? "Đang gửi…"
                                    : resendIn > 0
                                      ? `Gửi lại sau ${resendIn}s`
                                      : "Gửi lại mã"}
                            </button>
                            <button
                                type="button"
                                className="text-link"
                                disabled={busy !== null}
                                onClick={again}
                            >
                                Dùng email khác
                            </button>
                        </div>
                        <p className="small muted">
                            Không thấy email? Kiểm tra thư rác. Không chia sẻ mã
                            với bất kỳ ai.
                        </p>
                    </form>
                </>
            )}
            {step === "done" && (
                <>
                    {head(
                        "Đã đặt lại mật khẩu",
                        "Bạn đã được đăng xuất khỏi mọi thiết bị. Hãy đăng nhập lại bằng mật khẩu mới.",
                    )}
                    <p className="small muted" role="status">
                        Mật khẩu của bạn đã được cập nhật.
                    </p>
                    <button
                        className="button primary full"
                        type="button"
                        onClick={onBack}
                    >
                        Đăng nhập
                    </button>
                </>
            )}
            {captcha && (
                <Dialog
                    title="Xác minh bảo mật"
                    className="captcha-dialog"
                    onClose={() => setCaptcha(false)}
                >
                    <Hcaptcha
                        onVerify={sendRequest}
                        onError={(message) => {
                            setCaptcha(false);
                            setRequestError(message);
                        }}
                    />
                </Dialog>
            )}
        </>
    );
}
