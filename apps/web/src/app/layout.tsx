import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { siteUrl } from "@/lib/seo/site-url";
import { ServerAuthProvider } from "@/lib/auth/server/provider";
import { ExperienceProvider } from "@/components/layout/experience-provider";
import { MockProvider } from "@/mocks/store";
import { LiveRegion } from "@/components/layout/site-shell";
import { SiteFrame } from "@/components/layout/site-frame";
import { OfflineBanner } from "@/components/layout/offline-banner";
import { PwaRegistration } from "@/components/layout/pwa-registration";
import { AuthOverlay } from "@/features/auth/auth-overlay";
import "./globals.css";
import "@/features/auth/auth.css";
import "@/features/account/account.css";
import "@/features/purchase/purchase.css";
import "./ui-system.css";

export const viewport: Viewport = {
    themeColor: [
        { media: "(max-width: 767px)", color: "#ed8324" },
        { media: "(min-width: 768px)", color: "#ffffff" },
    ],
};

export const metadata: Metadata = {
    metadataBase: siteUrl(),
    title: {
        default: "ReOwn | Đồ cũ, khởi đầu mới",
        template: "%s | ReOwn",
    },
    description: "Không gian trao đổi đồ đã qua sử dụng dành cho sinh viên.",
    openGraph: {
        type: "website",
        siteName: "ReOwn",
        locale: "vi_VN",
        images: [{ url: "/icon.svg" }],
    },
};

const themeScript = `try{var t=localStorage.getItem("reown-theme");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({
    children,
}: Readonly<{ children: ReactNode }>) {
    return (
        <html lang="vi" suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: themeScript }} />
            </head>
            <body>
                <OfflineBanner />
                <PwaRegistration />
                <Suspense
                    fallback={
                        <div className="container" role="status">
                            Đang tải ReOwn…
                        </div>
                    }
                >
                    <ServerAuthProvider>
                        <ExperienceProvider>
                            <MockProvider>
                                <a className="skip-link" href="#noi-dung">
                                    Chuyển đến nội dung
                                </a>
                                <SiteFrame>{children}</SiteFrame>
                                <AuthOverlay />
                                <LiveRegion />
                            </MockProvider>
                        </ExperienceProvider>
                    </ServerAuthProvider>
                </Suspense>
            </body>
        </html>
    );
}
