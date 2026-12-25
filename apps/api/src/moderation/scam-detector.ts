export type ScamSignal = "external_link" | "bank_account";

const LINK =
    /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|vn|me|io|xyz|info|top|site|online|shop|link|ly)(?:\/\S*)?\b/i;
// 9-19 digits, optionally grouped by single spaces, dots or dashes (typical bank account numbers).
const ACCOUNT = /(?<![\d])(?:\d[ .-]?){9,19}(?![\d])/g;
const BANK_WORDS =
    /\b(?:stk|so tai khoan|tai khoan|chuyen khoan|ngan hang|bank|vietcombank|vcb|techcombank|tcb|mbbank|mb bank|bidv|vietinbank|agribank|acb|tpbank|sacombank|momo)\b/i;

/**
 * Basic, heuristic scam signals in free text. Pure and conservative: it only
 * flags, callers decide what to do. It is not proof of fraud.
 */
export function detectScamSignals(text: string): ScamSignal[] {
    const plain = text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/gi, "d");
    const signals: ScamSignal[] = [];
    if (LINK.test(plain)) signals.push("external_link");
    const numbers = plain.match(ACCOUNT) ?? [];
    const digitRuns = numbers.filter((n) => {
        const digits = n.replace(/\D/g, "").length;
        return digits >= 9 && digits <= 19;
    });
    // Long digit runs alone are common (phones are 10 digits), so require a bank context
    // unless the run is 12+ digits.
    if (
        digitRuns.some((n) => n.replace(/\D/g, "").length >= 12) ||
        (digitRuns.length > 0 && BANK_WORDS.test(plain))
    )
        signals.push("bank_account");
    return signals;
}
