import { Injectable, UnprocessableEntityException } from "@nestjs/common";
import { findBannedKeywords } from "../moderation/keyword-filter";
import { normalizeText } from "../moderation/text-normalize";
import { PrismaService } from "../prisma/prisma.service";

const TTL_MS = 60_000;

/**
 * Shared banned-keyword check. Use `assertAllowed` from any module (listings
 * now, chat later). Keywords are cached for one minute per process.
 */
@Injectable()
export class KeywordFilterService {
    private cache: { at: number; keywords: string[] } | null = null;
    constructor(private readonly prisma: PrismaService) {}

    invalidate() {
        this.cache = null;
    }

    private async keywords() {
        if (this.cache && Date.now() - this.cache.at < TTL_MS)
            return this.cache.keywords;
        const rows = await this.prisma.bannedKeyword.findMany({
            select: { keyword: true },
        });
        const keywords = rows.map((row) => row.keyword);
        this.cache = { at: Date.now(), keywords };
        return keywords;
    }

    async find(...texts: Array<string | null | undefined>) {
        const keywords = await this.keywords();
        if (!keywords.length) return [];
        return findBannedKeywords(
            texts.filter((text): text is string => !!text).join("\n"),
            keywords,
        );
    }

    /** Throws 422 when any text contains a banned keyword. The keyword itself is not disclosed. */
    async assertAllowed(...texts: Array<string | null | undefined>) {
        if ((await this.find(...texts)).length)
            throw new UnprocessableEntityException({
                message: "Nội dung chứa từ khóa bị cấm",
                code: "BANNED_KEYWORD",
            });
    }

    static normalize(keyword: string) {
        return normalizeText(keyword);
    }
}
