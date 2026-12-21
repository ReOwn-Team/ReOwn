import {
    Injectable,
    Logger,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";
import {
    createCipheriv,
    createDecipheriv,
    createHash,
    createHmac,
    randomBytes,
    randomInt,
} from "node:crypto";
import { OtpStore, type OtpRecord } from "./otp.store";
import { OtpMailProvider } from "./otp-mail.provider";
import { UsersService } from "../services/users.service";
import type { LoginUserDto, RegisterUserDto } from "../dtos/user.dto";
import type { OtpChallenge, OtpVerifyDto } from "../dtos/otp.dto";
import type { ForgotPasswordDto, ResetPasswordDto } from "../dtos/password.dto";
type Pending =
    | {
          purpose: "register";
          email: string;
          displayName: string;
          phone: string;
          passwordHash: string;
      }
    | { purpose: "login"; email: string; userId: string; fingerprint: string }
    | {
          purpose: "password_reset";
          email: string;
          // null = decoy challenge for an unknown/inactive email: it behaves
          // exactly like a real one (store, cooldown, attempts) but no email
          // is sent and no code can ever match.
          userId: string | null;
          fingerprint: string;
      };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
@Injectable()
export class OtpAuthService {
    private readonly logger = new Logger(OtpAuthService.name);
    constructor(
        private readonly store: OtpStore,
        private readonly mail: OtpMailProvider,
        private readonly users: UsersService,
    ) {}
    private secret(context: string) {
        const secret = process.env.OTP_SECRET ?? process.env.JWT_SECRET;
        if (!secret || secret.length < 32)
            throw new ServiceUnavailableException(
                "OTP secret is not configured",
            );
        return createHmac("sha256", secret)
            .update(`reown-otp:${context}`)
            .digest();
    }
    private digest(id: string, code: string) {
        return createHmac("sha256", this.secret("codes"))
            .update(`${id}:${code}`)
            .digest("hex");
    }
    private seal(value: Pending, id: string) {
        const iv = randomBytes(12),
            cipher = createCipheriv("aes-256-gcm", this.secret("payload"), iv);
        cipher.setAAD(Buffer.from(id));
        const bytes = Buffer.concat([
            cipher.update(JSON.stringify(value), "utf8"),
            cipher.final(),
        ]);
        return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString(
            "base64url",
        );
    }
    private open(sealed: string, id: string): Pending {
        const bytes = Buffer.from(sealed, "base64url"),
            decipher = createDecipheriv(
                "aes-256-gcm",
                this.secret("payload"),
                bytes.subarray(0, 12),
            );
        decipher.setAAD(Buffer.from(id));
        decipher.setAuthTag(bytes.subarray(12, 28));
        return JSON.parse(
            Buffer.concat([
                decipher.update(bytes.subarray(28)),
                decipher.final(),
            ]).toString("utf8"),
        );
    }
    private challenge(id: string, record: OtpRecord): OtpChallenge {
        return {
            requiresOtp: true,
            challengeId: id,
            emailHint: record.emailHint,
            expiresIn: Math.max(
                0,
                Math.floor((record.expiresAt - Date.now()) / 1000),
            ),
            resendAfter: 60,
        };
    }
    private async deliver(
        payload: Pending,
        id = randomBytes(32).toString("base64url"),
        previous?: OtpRecord,
    ) {
        this.mail.assertConfigured();
        const decoy =
            payload.purpose === "password_reset" && payload.userId === null;
        let code = String(randomInt(1000000)).padStart(6, "0");
        while(previous && this.digest(id,code)===previous.digest) code=String(randomInt(1000000)).padStart(6,"0");
        const [local, domain] = payload.email.split("@");
        const record: OtpRecord = {
            version: randomBytes(16).toString("hex"),
            // A decoy can never be satisfied: its digest is bound to a code nobody sees.
            digest: this.digest(id, decoy ? randomBytes(16).toString("hex") : code),
            sealed: this.seal(payload, id),
            recipientKey: createHmac("sha256", this.secret("recipient"))
                .update(payload.email)
                .digest("hex"),
            purpose: payload.purpose,
            emailHint: `${local.slice(0, 1)}***@${domain}`,
            expiresAt: Date.now() + 300000,
            ready: false,
            attempts: previous?.attempts ?? 0,
        };
        await this.store.reserve(id, record, previous?.version);
        try {
            if (!decoy)
                await this.mail.send(
                    payload.email,
                    code,
                    payload.purpose,
                    record.version,
                );
            await this.store.activate(id, record.version);
        } catch (error) {
            await this.store.discard(id, record.version);
            // Password reset must not reveal (via a delivery error that only
            // real accounts can hit) whether the account exists.
            if (payload.purpose !== "password_reset") throw error;
            this.logger.warn("Password reset email could not be delivered");
        }
        return this.challenge(id, record);
    }
    async register(dto: RegisterUserDto) {
        this.mail.assertConfigured();
        const value = await this.users.prepareRegistration(dto);
        return this.deliver({ purpose: "register", ...value });
    }
    async login(dto: LoginUserDto) {
        this.mail.assertConfigured();
        const { user, passwordHash } = await this.users.verifyCredentials(dto);
        return this.deliver({
            purpose: "login",
            email: user.email,
            userId: user.id,
            fingerprint: createHash("sha256")
                .update(passwordHash)
                .digest("hex"),
        });
    }
    /**
     * Starts a password reset. The response (shape, status, ~duration) is the
     * same whether or not the email belongs to an active account.
     */
    async forgotPassword(dto: ForgotPasswordDto) {
        this.mail.assertConfigured();
        const started = Date.now();
        const target = await this.users.findResetTarget(dto.email);
        const challenge = await this.deliver({
            purpose: "password_reset",
            email: dto.email,
            userId: target?.id ?? null,
            fingerprint: target?.fingerprint ?? randomBytes(32).toString("hex"),
        });
        const minimum = Number(process.env.PASSWORD_RESET_MIN_MS ?? 900);
        await sleep(Math.max(0, minimum - (Date.now() - started)));
        return challenge;
    }

    /** Consumes the one-time code, sets the password, revokes every session. */
    async resetPassword(dto: ResetPasswordDto) {
        const record = await this.store.consume(
            dto.challengeId,
            this.digest(dto.challengeId, dto.code),
            "reset",
        );
        const payload = this.open(record.sealed, dto.challengeId);
        if (payload.purpose !== "password_reset" || !payload.userId)
            throw new UnauthorizedException(
                "OTP is invalid, expired or already used",
            );
        const email = await this.users.resetPassword(
            payload.userId,
            payload.email,
            payload.fingerprint,
            dto.newPassword,
        );
        this.mail
            .sendPasswordChanged(email, randomBytes(16).toString("hex"))
            .catch(() =>
                this.logger.warn("Password change notice was not delivered"),
            );
    }

    async resend(id: string) {
        const previous = await this.store.read(id);
        if (!previous || !previous.ready || previous.expiresAt <= Date.now())
            throw new UnauthorizedException(
                "OTP challenge is invalid or expired",
            );
        return this.deliver(this.open(previous.sealed, id), id, previous);
    }
    async verify(dto: OtpVerifyDto) {
        const record = await this.store.consume(
            dto.challengeId,
            this.digest(dto.challengeId, dto.code),
            "auth",
        );
        const payload = this.open(record.sealed, dto.challengeId);
        if (payload.purpose === "password_reset")
            throw new UnauthorizedException(
                "OTP is invalid, expired or already used",
            );
        if (payload.purpose === "register")
            return this.users.completeRegistration(payload);
        return this.users.completeOtpLogin(
            payload.userId,
            payload.email,
            payload.fingerprint,
        );
    }
}
