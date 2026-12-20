"use client";

import { useEffect } from "react";

export default function TelegramSdk() {
  useEffect(() => {
    if (document.querySelector("script[data-telegram-sdk]")) return;
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js?65";
    script.async = true;
    script.dataset.telegramSdk = "true";
    document.head.appendChild(script);
  }, []);
  return null;
}
