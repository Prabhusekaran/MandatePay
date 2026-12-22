import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MandatePay",
  description:
    "Two AI agents for paying supplier invoices: Agent 1 tests the payment mandate against a year of real payments, Agent 2 pays only within the mandate the CFO signed.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
