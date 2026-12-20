"use client";

import dynamic from "next/dynamic";

const TelegramSdk = dynamic(() => import("./telegram-sdk"), { ssr: false });

export function TelegramSdkGate() {
  return <TelegramSdk />;
}
