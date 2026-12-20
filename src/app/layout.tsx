import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const space = Space_Grotesk({
  variable: "--font-space",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  weight: ["500", "700"],
});

export const metadata: Metadata = {
  title: "CallDuel",
  description: "A skill duel: clear three targets at a time, faster than your rival.",
  icons: {
    icon: "/callduel-mark.png",
    apple: "/callduel-mark.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#07090d",
  colorScheme: "dark",
};

const themeBoot = `(function(){try{var q=new URLSearchParams(location.search);var theme=q.get("cherry_theme")==="light"?"light":"dark";var lang=q.get("cherry_lang")||"en";var root=document.documentElement;root.lang=lang;root.dataset.cherryTheme=theme;root.classList.toggle("dark",theme!=="light");root.style.colorScheme=theme;}catch(e){}})();`;
const telegramBoot = `(function(){try{if((location.hash+location.search).indexOf("tgWebApp")===-1)return;var s=document.createElement("script");s.src="https://telegram.org/js/telegram-web-app.js?65";s.async=false;document.head.appendChild(s);}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${space.variable} ${jetbrains.variable} dark h-full antialiased`}
      data-cherry-theme="dark"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: telegramBoot }} />
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body className="min-h-full overflow-x-hidden bg-background text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
