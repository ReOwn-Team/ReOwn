# OTP email assets

- `otp.html`: shared responsive email layout, with inline styles and presentation tables.
- `otp.txt`: plain-text alternative; keep instructions consistent with HTML.
- `assets/reown-logo.png`: optimized copy of `apps/web/public/logo.png`, embedded via Resend's `content_id` attachment and `cid:reown-logo` reference. No remote image host is required. Run `node apps/api/scripts/sync-email-logo.cjs` from the repository root after changing the original logo.

The renderer supplies only `title`, `description`, `action`, and `code`. HTML values are escaped; unknown placeholders fail rendering. Never include secrets or recipient information in template assets. Development reads updated files; production caches them for the process lifetime.

Nest copies templates and the logo into the selected output directory (`dist` for builds, `.dev-dist` for development). `postbuild` renders both email variants and checks the packaged logo reference. Deploy the complete `dist` directory. Restart production after updating templates.

The browser preview checks layout only; it does not establish identical rendering across Gmail, Outlook and Apple Mail. The email keeps a text alternative and image alt text for clients that restrict HTML or images.
