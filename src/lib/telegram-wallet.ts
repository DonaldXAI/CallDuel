import { PublicKey, Transaction } from "@solana/web3.js";

type InjectedWallet = {
  publicKey?: { toBase58(): string } | null;
  connect: () => Promise<{ publicKey: { toBase58(): string } }>;
  signMessage: (message: Uint8Array, display?: string) => Promise<{ signature: Uint8Array } | Uint8Array>;
  signAndSendTransaction?: (transaction: Transaction) => Promise<{ signature: string } | string>;
  signTransaction?: (transaction: Transaction) => Promise<Transaction>;
};

export function injectedWallet(): InjectedWallet | null {
  if (typeof window === "undefined") return null;
  const host = window as Window & { phantom?: { solana?: InjectedWallet }; solana?: InjectedWallet };
  return host.phantom?.solana ?? host.solana ?? null;
}

export async function connectInjectedWallet(): Promise<string> {
  const wallet = injectedWallet();
  if (!wallet) {
    throw new Error("No Solana wallet is available in this browser. Open CallDuel in a wallet browser, or connect Phantom.");
  }
  const connected = await wallet.connect();
  const address = connected.publicKey?.toBase58() || wallet.publicKey?.toBase58();
  if (!address) throw new Error("The wallet did not return an address.");
  new PublicKey(address);
  return address;
}

export async function signWalletMessage(message: string): Promise<string> {
  const wallet = injectedWallet();
  if (!wallet) throw new Error("Connect a Solana wallet first.");
  const signed = await wallet.signMessage(new TextEncoder().encode(message), "utf8");
  const bytes = signed instanceof Uint8Array ? signed : signed.signature;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function sendWalletTransaction(transaction: Transaction, sendRaw: (raw: Uint8Array) => Promise<string>): Promise<string> {
  const wallet = injectedWallet();
  if (!wallet) throw new Error("Connect a Solana wallet first.");
  if (wallet.signAndSendTransaction) {
    const sent = await wallet.signAndSendTransaction(transaction);
    return typeof sent === "string" ? sent : sent.signature;
  }
  if (!wallet.signTransaction) throw new Error("This wallet cannot sign the entry payment.");
  const signed = await wallet.signTransaction(transaction);
  return sendRaw(signed.serialize());
}
