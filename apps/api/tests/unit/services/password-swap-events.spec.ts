import { createHash } from "node:crypto";
import type { PrismaService } from "../../../src/prisma/prisma.service";
import type { AccessTokenProvider } from "../../../src/providers/access-token.provider";
import type { PasswordProvider } from "../../../src/providers/password.provider";
import type { SessionEventsService } from "../../../src/redis/session-events.service";
import type { SessionsService } from "../../../src/services/sessions.service";
import { UsersService } from "../../../src/services/users.service";

function setup(updated = 1) {
    const steps: unknown[] = [];
    const row = {
        email: "a@example.com",
        status: "active",
        passwordHash: "old-hash",
    };
    const tx = {
        user: {
            findUnique: async () => row,
            updateMany: async () => ({ count: updated }),
        },
    };
    const service = new UsersService(
        {
            user: tx.user,
            $transaction: async (run: (client: unknown) => unknown) => {
                const result = await run(tx);
                steps.push("commit");
                return result;
            },
        } as unknown as PrismaService,
        {
            hash: async () => "new-hash",
            verify: async () => true,
        } as unknown as PasswordProvider,
        {} as AccessTokenProvider,
        { revokeAllForUser: async () => 1 } as unknown as SessionsService,
        {
            publish: (event: unknown) => steps.push(event),
        } as unknown as SessionEventsService,
    );
    const fingerprint = createHash("sha256").update("old-hash").digest("hex");
    return { service, steps, fingerprint };
}

describe("session events on password updates", () => {
    it("announces every session after a reset commits", async () => {
        const t = setup();
        await t.service.resetPassword(
            "u1",
            "a@example.com",
            t.fingerprint,
            "new",
        );
        expect(t.steps).toEqual([
            "commit",
            { userId: "u1", keepFamilyId: undefined },
        ]);
    });

    it("keeps the calling session on a password change", async () => {
        const t = setup();
        await t.service.changePassword("u1", "fam-1", "old", "new");
        expect(t.steps).toEqual([
            "commit",
            { userId: "u1", keepFamilyId: "fam-1" },
        ]);
    });

    it("stays silent when the update loses the race", async () => {
        const t = setup(0);
        await expect(
            t.service.changePassword("u1", "fam-1", "old", "new"),
        ).rejects.toThrow();
        expect(t.steps).toEqual([]);
    });
});
