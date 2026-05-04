// Root layout. Used by future React-rendered routes; the landing page is
// served as a static HTML rewrite to /preview.html (see next.config.ts).
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Talanti — A small, considered tool for a job market that doesn't see you yet",
  description:
    "Talanti reads your resume the way the screening software does, then shows you exactly where the gap is. Free for every application.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
