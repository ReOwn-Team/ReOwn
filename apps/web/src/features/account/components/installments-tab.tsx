"use client";

import Link from "next/link";
import { ArrowRight, CalendarDays } from "lucide-react";

import "@/features/account/components/installments-tab.css";

/** Installments (trả góp / trả sau) are not available yet: no lender is integrated. */
export function InstallmentsTab() {
    return (
        <section className="installments" aria-labelledby="installments-title">
            <header className="installments-heading">
                <div>
                    <h1 id="installments-title">Trả sau</h1>
                    <p>Tính năng trả góp / trả sau đang phát triển.</p>
                </div>
            </header>
            <div className="installments-list-panel">
                <div className="installments-empty">
                    <CalendarDays size={28} strokeWidth={1.5} aria-hidden="true" />
                    <h3>Đang phát triển</h3>
                    <p>Hiện ReOwn chỉ hỗ trợ thanh toán tiền mặt khi gặp trực tiếp.</p>
                    <Link href="/orders" className="installments-empty-link">
                        Xem đơn mua <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </div>
            </div>
        </section>
    );
}
