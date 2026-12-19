"use client";

import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { CherryWalletAdapter } from "@cherrydotfun/miniapp-sdk/solana";
import { CherryMiniAppProvider } from "@cherrydotfun/miniapp-sdk/react";

const endpoint =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";

export function Providers({ children }: { children: ReactNode }) {
  const wallets = useMemo(() => [new CherryWalletAdapter()], []);
  return (
    <CherryMiniAppProvider>
      <ConnectionProvider endpoint={endpoint}>
        <WalletProvider wallets={wallets} autoConnect>
          {children}
        </WalletProvider>
      </ConnectionProvider>
    </CherryMiniAppProvider>
  );
}
