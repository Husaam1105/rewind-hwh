import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "REWIND",
  description: "Incident command with memory you can trust",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
