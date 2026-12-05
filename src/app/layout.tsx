import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Providers } from "@/components/app/providers";

/**
 * Inter, self-hosted (SPEC.md UI/UX). next/font preloads the Latin file and gives the fallback
 * font matching metrics, so there is no layout shift. "optional" rather than "swap": when the
 * file arrives after the first paint, a swap repaints the text, and that repaint becomes the
 * page's Largest Contentful Paint (seen in CI as 2.7–3.4 s against a 0.7 s first paint). With
 * "optional" that one page view keeps the matched fallback; the next one uses Inter.
 */
const inter = localFont({
  src: [
    { path: "./fonts/inter-latin-wght-normal.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/inter-latin-ext-wght-normal.woff2", weight: "100 900", style: "normal" },
  ],
  variable: "--font-inter",
  display: "optional",
  preload: true,
});

export const metadata: Metadata = {
  title: { default: "Tasks", template: "%s · Tasks" },
  description: "Task management for [COMPANY]",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "white" },
    { media: "(prefers-color-scheme: dark)", color: "black" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request so its scripts carry that request's CSP nonce (src/proxy.ts).
  await connection();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
