import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "bear-swap",
  description:
    "Find disjoint 2- and 3-way swaps for UC Berkeley discussion and lab sections.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
