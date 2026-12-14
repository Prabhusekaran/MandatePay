import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MandatePay",
  description:
    "An AI agent that can propose payments, but can only pay inside a mandate.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
