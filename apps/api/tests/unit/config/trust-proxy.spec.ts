import { describe, expect, it } from "@jest/globals";
import { parseTrustProxy } from "../../../src/config/trust-proxy";

describe("parseTrustProxy", () => {
    it.each([undefined, "", "  ", "false", "0"])(
        "defaults to not trusting proxies for %p",
        (raw) => {
            expect(parseTrustProxy(raw)).toBe(false);
        },
    );

    it("parses hop counts and address lists", () => {
        expect(parseTrustProxy("1")).toBe(1);
        expect(parseTrustProxy(" 2 ")).toBe(2);
        expect(parseTrustProxy("loopback, 10.0.0.0/8")).toBe(
            "loopback, 10.0.0.0/8",
        );
    });

    it.each(["true", "TRUE", "-1"])("rejects unsafe value %p", (raw) => {
        expect(() => parseTrustProxy(raw)).toThrow();
    });
});
