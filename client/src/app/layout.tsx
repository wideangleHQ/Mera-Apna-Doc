import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { DemoPanel } from "@/components/demo-panel";
import { ThemeScript } from "@/components/theme";
import "./globals.css";

// One variable file covers every weight used (400–700).
const manrope = localFont({
  src: "../assets/Fonts/Manrope/Manrope-VariableFont_wght.ttf",
  weight: "200 800",
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  title: "MeraApnaDoc",
  description: "Consult your own doctor online.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={manrope.variable} suppressHydrationWarning>
      <body className="antialiased">
        <ThemeScript />
        {children}
        <DemoPanel />
      </body>
    </html>
  );
}
