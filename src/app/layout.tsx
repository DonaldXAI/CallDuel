import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "CallDuel",
  description: "A skill duel: clear the same ten targets faster than your rival.",
};

const themeBoot = `(function(){try{var q=new URLSearchParams(location.search);var theme=q.get("cherry_theme")==="light"?"light":"dark";var lang=q.get("cherry_lang")||"en";var root=document.documentElement;root.lang=lang;root.dataset.cherryTheme=theme;root.classList.toggle("dark",theme!=="light");root.style.colorScheme=theme;}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
      data-cherry-theme="dark"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body className="min-h-full overflow-x-hidden bg-background text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
