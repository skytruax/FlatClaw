import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "@/styles/globals.css";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";

const sans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
});
const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

const description =
  "Run AI agents on infrastructure you own. Connect FlatCode for VS Code and the native FlatCoworker desktop app to team models and tools through FlatClaw Gateway.";

export const metadata: Metadata = {
  metadataBase: new URL("https://flatclaw.org"),
  title: {
    default: "FlatClaw — the open-source Private AI Platform",
    template: "%s · FlatClaw",
  },
  description,
  openGraph: {
    title: "FlatClaw — the open-source Private AI Platform",
    description,
    url: "https://flatclaw.org",
    siteName: "FlatClaw",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "FlatClaw — the open-source Private AI Platform",
    description,
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen flex flex-col bg-[hsl(var(--fc-bg-primary))]">
        <SiteNav />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
