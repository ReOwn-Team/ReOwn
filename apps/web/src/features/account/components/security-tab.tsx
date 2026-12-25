"use client";

import { ChangePasswordForm } from "./change-password-form";
import { DataExport } from "./data-export";
import { DeleteAccount } from "./delete-account";
import { PushSettings } from "./push-settings";

export function SecurityTab() {
    return (
        <div className="stack">
            <ChangePasswordForm />
            <PushSettings />
            <DataExport />
            <DeleteAccount />
        </div>
    );
}
