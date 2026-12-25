import { BadRequestException } from "@nestjs/common";

// Decimal digit block starts; unrecognized Unicode decimal digits are still treated as digits.
const decimalZeros = [
    0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66,
    0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0, 0x1810,
    0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620,
    0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30,
    0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650,
    0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x16a60,
    0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140,
    0x1e2f0, 0x1e950,
];
function normalize(text: string): string {
    return text
        .normalize("NFKC")
        .replace(/\p{Cf}/gu, "")
        .replace(/\p{Decimal_Number}/gu, (character) => {
            const code = character.codePointAt(0)!;
            const start = decimalZeros.find(
                (zero) => code >= zero && code < zero + 10,
            );
            return start === undefined ? "0" : String(code - start);
        });
}
function stripDates(text: string): string {
    return text.replace(
        /\b(\d{1,4})([/.\-])(\d{1,2})\2(\d{1,4})\b/g,
        (
            match,
            first: string,
            _separator: string,
            middle: string,
            last: string,
        ) => {
            const year = Number(first.length === 4 ? first : last);
            const month = Number(middle);
            const day = Number(first.length === 4 ? last : first);
            if (
                (first.length !== 4 && last.length !== 4) ||
                year < 1900 ||
                year > 2100 ||
                month < 1 ||
                month > 12 ||
                day < 1 ||
                day > 31
            )
                return match;
            const date = new Date(Date.UTC(year, month - 1, day));
            return date.getUTCFullYear() === year &&
                date.getUTCMonth() === month - 1 &&
                date.getUTCDate() === day
                ? " "
                : match;
        },
    );
}

// Recent same-sender fragments are concatenated only inside one conversation; this remains heuristic.
export function validateMessage(
    body: string,
    recentBodies: string[] = [],
): void {
    const text = normalize(body);
    const fragments = [text];
    if (/^[\d\s()+.\-]+$/u.test(text)) {
        for (const previous of [...recentBodies].reverse()) {
            const part = normalize(previous);
            if (!/^[\d\s()+.\-]+$/u.test(part)) break;
            fragments.unshift(part);
        }
    }
    const context = stripDates(fragments.join("\n")).replace(
        /\b\d{1,3}(?:[.,]\d{3}){2,}[ \t]*(?:đồng\b|vnd\b|₫)/giu,
        " ",
    );
    if (
        /(?:\+?\d[\s().-]*){7,}/u.test(context) ||
        /@\s*[\w.-]+|\b[\w-]+\s*\.\s*(?:com|net|org|vn|io|me)\b|(?:https?:\/\/|www\.)|\b(?:zalo|telegram|whatsapp|facebook|instagram|email|e-mail|phone|mobile|contact|bank|iban|swift|account|stk|sđt)\b|số\s*(?:điện\s*thoại|tài\s*khoản)|ngân\s*hàng/i.test(
            text,
        )
    ) {
        throw new BadRequestException(
            "Message may contain contact or payment details",
        );
    }
}
