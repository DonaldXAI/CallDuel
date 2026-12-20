import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { Providers } from "@/components/providers";
import { TelegramSdkGate } from "@/components/telegram-sdk-gate";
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
  metadataBase: new URL("https://callduel1.vercel.app"),
  title: "CallDuel",
  description: "A skill duel: clear three targets at a time, faster than your rival.",
  icons: {
    icon: "/callduel-mark.png",
    apple: "/callduel-logo.png",
  },
  openGraph: {
    title: "CallDuel",
    description: "A skill duel: clear three targets at a time, faster than your rival.",
    url: "https://callduel1.vercel.app",
    siteName: "CallDuel",
    images: [{ url: "/callduel-banner.png", width: 640, height: 360, alt: "CallDuel" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "CallDuel",
    description: "A skill duel: clear three targets at a time, faster than your rival.",
    images: ["/callduel-banner.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#07090d",
  colorScheme: "dark",
};

const themeBoot = `(function(){try{var q=new URLSearchParams(location.search);var theme=q.get("cherry_theme")==="light"?"light":"dark";var lang=q.get("cherry_lang")||"en";var root=document.documentElement;root.lang=lang;root.dataset.cherryTheme=theme;root.classList.toggle("dark",theme!=="light");root.style.colorScheme=theme;function sync(){var visual=window.visualViewport&&window.visualViewport.height;var height=Math.round(Math.min(window.innerHeight||0,visual||window.innerHeight||0));if(height>0)root.style.setProperty("--app-height",height+"px");}sync();window.addEventListener("resize",sync);if(window.visualViewport)window.visualViewport.addEventListener("resize",sync);}catch(e){}})();`;
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${space.variable} ${jetbrains.variable} dark h-full antialiased`}
      data-cherry-theme="dark"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body className="h-full overflow-hidden bg-background text-foreground">
        <TelegramSdkGate />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
