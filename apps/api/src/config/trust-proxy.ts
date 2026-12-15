/**
 * Parses the TRUST_PROXY environment variable into a value for Express's
 * `trust proxy` setting.
 *
 * - unset / empty / "false" / "0": do not trust proxy headers (safe default;
 *   req.ip is the socket address and X-Forwarded-For is ignored).
 * - integer N (e.g. "1"): trust exactly N proxy hops in front of the app.
 * - anything else (e.g. "loopback", "10.0.0.0/8,loopback"): passed through as
 *   an Express trust-proxy address list.
 * - "true" is rejected: trusting every hop lets clients spoof their IP and
 *   bypass per-IP rate limits.
 */
export function parseTrustProxy(
    raw: string | undefined,
): number | string | false {
    const value = raw?.trim();
    if (!value || value.toLowerCase() === "false") return false;
    if (value.toLowerCase() === "true") {
        throw new Error(
            "TRUST_PROXY=true is unsafe; set the number of proxy hops (e.g. 1) or an address list",
        );
    }
    if (/^\d+$/.test(value)) {
        const hops = Number(value);
        return hops === 0 ? false : hops;
    }
    if (value.startsWith("-")) throw new Error("TRUST_PROXY must not be negative");
    return value;
}
