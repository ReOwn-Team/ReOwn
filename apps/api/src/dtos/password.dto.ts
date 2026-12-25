import { z } from "zod";
import { emailSchema, passwordSchema } from "./user.dto";
import { otpVerifySchema } from "./otp.dto";

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = otpVerifySchema
    .extend({ newPassword: passwordSchema })
    .strict();

export const changePasswordSchema = z
    .object({
        currentPassword: z.string().min(1).max(128),
        newPassword: passwordSchema,
    })
    .strict()
    .refine((value) => value.currentPassword !== value.newPassword, {
        path: ["newPassword"],
        message: "New password must differ from the current password",
    });

export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

export const deleteAccountSchema = z
    .object({ password: z.string().min(1).max(128) })
    .strict();
export type DeleteAccountDto = z.infer<typeof deleteAccountSchema>;
