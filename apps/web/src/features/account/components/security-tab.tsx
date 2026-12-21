"use client";

import { ChangePasswordForm } from "./change-password-form";
import { PushSettings } from "./push-settings";

export function SecurityTab() {
    return (
        <div className="stack">
            <ChangePasswordForm />
            <PushSettings />
        </div>
    );
}
