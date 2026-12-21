"use client";

import { CalendarDays } from "lucide-react";

import "@/features/account/components/installments-tab.css";

export function InstallmentsTab() {
    return (
        <section className="installments" aria-labelledby="installments-title">
            <header className="installments-heading">
                <div>
                    <h1 id="installments-title">Trả sau</h1>
                    <p>Hiện ReOwn chỉ hỗ trợ thanh toán tiền mặt khi nhận hàng.</p>
                </div>
            </header>
            <div className="installments-list-panel">
                <div className="installments-empty">
                    <CalendarDays size={28} strokeWidth={1.5} aria-hidden="true" />
                    <h3>Tính năng trả sau đang phát triển</h3>
                    <p>Chúng tôi sẽ thông báo khi bạn có thể chia nhỏ thanh toán cho đơn hàng.</p>
                </div>
            </div>
        </section>
    );
}
