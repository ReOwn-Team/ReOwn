import { readFileSync } from "node:fs";
import { join } from "node:path";

type TemplateValues = Record<string, string>;
type Templates = { html: string; text: string; logo: string };
const cachedTemplates: Partial<Record<string, Templates>> = {};

function loadTemplates(name = "otp"): Templates {
    // Resolve alongside the compiled module, independently of the process cwd.
    // In development Nest copies edited assets without restarting the process.
    const cached = cachedTemplates[name];
    if (process.env.NODE_ENV === "production" && cached) return cached;
    const templates = {
        html: readFileSync(join(__dirname, "templates", `${name}.html`), "utf8"),
        text: readFileSync(join(__dirname, "templates", `${name}.txt`), "utf8"),
        logo: readFileSync(
            join(__dirname, "templates", "assets", "reown-logo.png"),
        ).toString("base64"),
    };
    if (process.env.NODE_ENV === "production") cachedTemplates[name] = templates;
    return templates;
}

function escapeHtml(value: string) {
    const entities: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    };
    return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function interpolate(template: string, values: TemplateValues, html: boolean) {
    return template.replace(
        /{{\s*([^{}]+?)\s*}}/g,
        (_placeholder, key: string) => {
            if (!Object.prototype.hasOwnProperty.call(values, key)) {
                throw new Error(`Unknown OTP email placeholder: ${key}`);
            }
            const value = values[key];
            return html ? escapeHtml(value) : value;
        },
    );
}

const attachments = (logo: string) => [
    {
        filename: "reown-logo.png",
        content: logo,
        content_type: "image/png",
        content_id: "reown-logo",
    },
];

const COPY = {
    register: {
        title: "Xác nhận email của bạn",
        action: "xác nhận đăng ký",
        description: "Nhập mã sau trên ReOwn để hoàn tất đăng ký tài khoản.",
    },
    login: {
        title: "Xác nhận đăng nhập",
        action: "đăng nhập",
        description: "Dùng mã sau để đăng nhập vào tài khoản ReOwn của bạn.",
    },
    password_reset: {
        title: "Đặt lại mật khẩu",
        action: "đặt lại mật khẩu",
        description:
            "Nhập mã sau trên ReOwn để đặt mật khẩu mới cho tài khoản của bạn.",
    },
} as const;

export function otpEmail(
    code: string,
    purpose: "register" | "login" | "password_reset",
) {
    if (!/^\d{6}$/.test(code)) throw new Error("Invalid OTP email code");
    const { title, action, description } = COPY[purpose];
    const values = { title, description, action, code };
    const templates = loadTemplates();
    return {
        subject: `${code} là mã ${action} ReOwn`,
        text: interpolate(templates.text, values, false),
        html: interpolate(templates.html, values, true),
        attachments: attachments(templates.logo),
    };
}

/** Security notice sent after a password change/reset. Never contains a secret. */
export function passwordChangedEmail(when = new Date()) {
    const time = when.toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        dateStyle: "short",
        timeStyle: "short",
    });
    const values = {
        title: "Mật khẩu đã được thay đổi",
        description: `Mật khẩu tài khoản ReOwn của bạn vừa được thay đổi lúc ${time} (giờ Việt Nam).`,
        detail: "Vì lý do bảo mật, các thiết bị khác đã bị đăng xuất khỏi tài khoản của bạn.",
    };
    const templates = loadTemplates("password-changed");
    return {
        subject: "Mật khẩu ReOwn của bạn đã được thay đổi",
        text: interpolate(templates.text, values, false),
        html: interpolate(templates.html, values, true),
        attachments: attachments(templates.logo),
    };
}
