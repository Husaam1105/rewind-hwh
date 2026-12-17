import type { ReactNode } from "react";
import { Nav } from "../components/nav";
import "./globals.css";

export const metadata = {
  title: "REWIND",
  description: "Incident command with memory you can trust",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <Nav />
        <main className="mx-auto max-w-7xl px-6 py-6">{children}</main>
      </body>
    </html>
  );
}
