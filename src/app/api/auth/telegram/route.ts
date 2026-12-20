import { telegramAuthResponse } from "@/lib/telegram-auth";

export async function POST(request: Request) {
  return telegramAuthResponse(request);
}
