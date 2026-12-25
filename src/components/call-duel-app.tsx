"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  applyCherryContextToDocument,
  useCherryApp,
  useCherryDisplayContext,
  useCherryEnvironment,
  useCherryMiniApp,
  useCherryBlink,
  useCherryNavigate,
  useCherryShare,
} from "@cherrydotfun/miniapp-sdk/react";
import { withAppReference, withTransactionLabel } from "@cherrydotfun/miniapp-sdk/solana";
import { APP_ID, PRIVACY_URL, TERMS_URL, TOKEN_DECIMALS, TOKEN_SYMBOL } from "@/lib/cherry";
import { formatRhive, parseEntryAmount, publicRhiveMint, RHIVE_PRESETS } from "@/lib/rhive";
import { api, restoreSessionToken, setSessionToken } from "@/lib/api-client";
import { copyFor } from "@/lib/i18n";
import { walletErrorMessage } from "@/lib/wallet-errors";
import { rankedFundingMessage } from "@/lib/funding";
import WinOverlay from "@/components/WinOverlay";
import { ReactionDuel } from "@/components/games/ReactionDuel";
import { NumberSprint } from "@/components/games/NumberSprint";
import { StopTimer } from "@/components/games/StopTimer";
import { MemoryGrid } from "@/components/games/MemoryGrid";
import { StroopReflex } from "@/components/games/StroopReflex";
import { MathBlitz } from "@/components/games/MathBlitz";
import { SequenceEcho } from "@/components/games/SequenceEcho";
import { OddOneOut } from "@/components/games/OddOneOut";
import { LaneDodger } from "@/components/games/LaneDodger";
import { GAME_TYPES, GAMES, formatGameScore, type GameType } from "@/lib/games";
import { duelIdFromStartParam, telegramDuelLink, telegramStartParam } from "@/lib/telegram-app";
import {
  TON_USD_PRESETS,
  formatStake,
  parseStakeAmount,
  telegramStakeBounds,
  winnerStake,
  type StakeAsset,
} from "@/lib/stake";

type TelegramWebApp = {
  initData: string;
  initDataUnsafe?: { start_param?: string };
  ready: () => void;
  expand: () => void;
  disableVerticalSwipes?: () => void;
  viewportStableHeight?: number;
  onEvent?: (event: string, handler: () => void) => void;
  openTelegramLink: (url: string) => void;
  BackButton: { show: () => void; hide: () => void; onClick: (handler: () => void) => void; offClick: (handler: () => void) => void };
  contentSafeAreaInset?: { top: number; bottom: number; left: number; right: number };
  safeAreaInset?: { top: number; bottom: number; left: number; right: number };
};

function telegramLaunch(): boolean {
  if (typeof window === "undefined") return false;
  return /tgWebApp/.test(window.location.hash + window.location.search);
}

function telegramApp(): TelegramWebApp | null {
  if (typeof window === "undefined") return null;
  const app = (window as Window & { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
  return app?.initData ? app : null;
}

async function waitForTelegramApp(): Promise<TelegramWebApp> {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const app = telegramApp();
    if (app) return app;
    await new Promise((resolve) => window.setTimeout(resolve, 40));
  }
  throw new Error("Telegram did not finish opening CallDuel. Close it and open it again.");
}

function telegramLaunchParam(): string {
  if (typeof window === "undefined") return "";
  return telegramStartParam(telegramApp()?.initDataUnsafe?.start_param || new URLSearchParams(window.location.search).get("tgWebAppStartParam"));
}

function telegramStartDuelId(): string | null {
  return duelIdFromStartParam(telegramLaunchParam());
}

function visibleAppHeight(): number {
  const values = [window.innerHeight];
  const visual = window.visualViewport?.height;
  if (visual && visual > 0) values.push(visual);
  const telegram = telegramApp()?.viewportStableHeight;
  if (typeof telegram === "number" && telegram > 0) values.push(telegram);
  const cssStable = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tg-viewport-stable-height"));
  if (Number.isFinite(cssStable) && cssStable > 0) values.push(cssStable);
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  return usable.length ? Math.round(Math.min(...usable)) : 0;
}

function applyVisibleAppHeight() {
  const height = visibleAppHeight();
  if (height > 0) document.documentElement.style.setProperty("--app-height", `${height}px`);
}

type UserView = {
  userKey: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  wallet: string | null;
  paymentWallet: string | null;
  wins: number;
  losses: number;
  bestMs: number | null;
  guest: boolean;
};

type PlayerCard = {
  userKey: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
};

type DuelView = {
  id: string;
  status: string;
  kind: "practice" | "free" | "ranked";
  stakeLamports: number;
  entryAmountRhive: number;
  stakeAsset?: StakeAsset;
  potRhive: number;
  commissionRhive: number;
  winnerRhive: number;
  seed: string | null;
  creatorKey: string | null;
  opponentKey: string | null;
  participating: boolean;
  unfinished: boolean;
  creatorMs: number | null;
  opponentMs: number | null;
  creatorHits: number | null;
  opponentHits: number | null;
  winnerKey: string | null;
  youAreCreator: boolean;
  youReserved?: boolean;
  yourMs: number | null;
  theirMs: number | null;
  yourHits: number | null;
  theirHits: number | null;
  winnerLamports: number;
  commissionLamports: number;
  expiresAt: string | null;
  durationLabel: string;
  gameType: string;
  gameLabel: string;
  scoreLabel: string;
  lowerIsBetter: boolean;
  tie: boolean;
  creator: PlayerCard | null;
  opponent: PlayerCard | null;
};

type BoardRow = {
  userKey: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  wins: number;
  bestMs: number | null;
};

type Screen = "home" | "play" | "duel" | "live" | "ranks" | "profile" | "players";
type DuelMode = "free" | "ranked";

const RUN_LIMIT_MS = 120_000;

function duelPathId(initialDuelId?: string) {
  if (typeof window !== "undefined") {
    const match = window.location.pathname.match(/^\/duel\/([^/]+)/);
    if (match?.[1]) return match[1];
    if (window.location.pathname === "/") return null;
  }
  return initialDuelId ?? null;
}

function remainingMs(expiresAt: string | null) {
  if (!expiresAt) return null;
  return new Date(expiresAt).getTime() - Date.now();
}

function countdown(expiresAt: string | null) {
  const ms = remainingMs(expiresAt);
  if (ms === null) return null;
  if (ms <= 0) return "00:00";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatRunClock(ms: number) {
  const clamped = Math.max(0, ms);
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
}

function winStreak(mine: DuelView[], userKey: string) {
  let streak = 0;
  for (const duel of mine) {
    if (duel.kind === "practice" || duel.status !== "done") continue;
    if (duel.tie || duel.winnerKey !== userKey) break;
    streak += 1;
  }
  return streak;
}

const rhive = (amount: number) => formatRhive(amount);
function duelStakeLabel(duel: { entryAmountRhive: number; stakeAsset?: StakeAsset }) {
  const asset = duel.stakeAsset ?? "rhive";
  return asset === "rhive" ? formatRhive(duel.entryAmountRhive) : formatStake(duel.entryAmountRhive, asset);
}

export function CallDuelApp({ initialDuelId }: { initialDuelId?: string }) {
  const { isEmbedded: inCherry } = useCherryEnvironment();
  const { isReady, launchToken, error: cherryError } = useCherryMiniApp();
  const display = useCherryDisplayContext();
  const cherry = useCherryApp();
  const navigate = useCherryNavigate();
  const share = useCherryShare();
  const blink = useCherryBlink();
  const wallet = useWallet();
  const { connection } = useConnection();
  const copy = copyFor(display.locale);
  const exchanged = useRef<string | null>(null);

  const [blocked, setBlocked] = useState(false);
  const [user, setUser] = useState<UserView | null>(null);
  const [paidOpen, setPaidOpen] = useState(false);
  const [open, setOpen] = useState<DuelView[]>([]);
  const [mine, setMine] = useState<DuelView[]>([]);
  const [leaders, setLeaders] = useState<BoardRow[]>([]);
  const [friends, setFriends] = useState<BoardRow[]>([]);
  const [screen, setScreen] = useState<Screen>("home");
  const [active, setActive] = useState<DuelView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ageOk, setAgeOk] = useState(false);
  const [mode, setMode] = useState<DuelMode>("free");
  const [rail, setRail] = useState<"all" | GameType>("all");
  const [pay, setPay] = useState<null | { duelId: string; kind: "create" | "join"; treasury: string; amountRhive: number; mint: string; decimals: number; baseUnits: string; stakeAsset: StakeAsset; deposit?: boolean; memo?: string; payUrl?: string; qr?: string; tonAmount?: string }>(null);
  const [entryAmount, setEntryAmount] = useState("1000");
  const [rankedMin, setRankedMin] = useState(500);
  const [rankedMax, setRankedMax] = useState(5000);
  const [tokenMint, setTokenMint] = useState(publicRhiveMint());
  const [tokenDecimals, setTokenDecimals] = useState(TOKEN_DECIMALS);
  const [paying, setPaying] = useState(false);
  const [payNotice, setPayNotice] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(0);
  const [didWin, setDidWin] = useState(false);
  const [seenWinId, setSeenWinId] = useState<string | null>(null);
  const [inTelegram, setInTelegram] = useState(false);
  const [groupUrl, setGroupUrl] = useState<string | null>(null);
  const [players, setPlayers] = useState<Array<{ duelId: string; displayName: string; handle: string | null; avatarUrl: string | null; gameLabel: string; entryAmount: number; stakeAsset: StakeAsset; ranked: boolean }>>([]);
  const linkedId = blink?.route?.match(/\/duel\/([^/?]+)/)?.[1] || duelPathId(initialDuelId) || telegramStartDuelId();
  const openedLink = useRef<string | null>(null);
  const refreshedDone = useRef<string | null>(null);
  const viewingDuelId = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  function adoptDuel(duel: DuelView) {
    viewingDuelId.current = duel.id;
    setActive(duel);
  }

  useEffect(() => {
    applyCherryContextToDocument({ locale: display.locale, colorScheme: display.colorScheme ?? "dark" });
    const theme = display.colorScheme === "light" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.cherryTheme = theme;
  }, [display.locale, display.colorScheme]);

  const refresh = useCallback(async () => {
    const [me, duels, board, waiting] = await Promise.all([
      api<{
        user: UserView;
        paidDuelsOpen: boolean;
        ranked: { defaultEntry: number; minEntry: number; maxEntry: number | null };
        token: { mint: string; decimals: number };
        groupUrl?: string | null;
      }>("/api/me"),
      api<{ open: DuelView[]; mine: DuelView[] }>("/api/duels"),
      api<{ leaders: BoardRow[]; friends: BoardRow[] }>("/api/leaderboard"),
      api<{ players: typeof players }>("/api/players"),
    ]);
    setUser(me.user);
    setGroupUrl(me.groupUrl ?? null);
    setPlayers(waiting.players);
    setPaidOpen(me.paidDuelsOpen);
    setRankedMin(me.ranked.minEntry);
    if (me.ranked.maxEntry != null) setRankedMax(me.ranked.maxEntry);
    setTokenMint(me.token.mint);
    setTokenDecimals(me.token.decimals);
    setEntryAmount((current) => (current === "1000" || current === "0.02" ? String(me.ranked.defaultEntry) : current));
    setOpen(duels.open);
    setMine(duels.mine);
    setLeaders(board.leaders);
    setFriends(board.friends);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const access = await fetch("/api/access").then((r) => r.json() as Promise<{ blocked?: boolean }>);
        if (cancelled) return;
        if (access.blocked) {
          setBlocked(true);
          return;
        }
        if (inCherry) {
          setSessionToken(null);
          return;
        }
        if (telegramLaunch()) {
          setInTelegram(true);
          setEntryAmount("3");
          const telegram = await waitForTelegramApp();
          telegram.ready();
          telegram.expand();
          telegram.disableVerticalSwipes?.();
          applyVisibleAppHeight();
          telegram.onEvent?.("viewportChanged", applyVisibleAppHeight);
          setSessionToken(null);
          const response = await fetch("/api/telegram/auth", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ initData: telegram.initData }),
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Telegram sign-in failed");
          if (cancelled) return;
          setSessionToken(body.session);
          await refresh();
          if (telegramLaunchParam() === "find") setScreen("players");
          return;
        }
        if (restoreSessionToken()) {
          try {
            await refresh();
            return;
          } catch {
            setSessionToken(null);
          }
        }
        const guest = await fetch("/api/auth/guest", { method: "POST" }).then(async (r) => {
          const body = await r.json();
          if (!r.ok) throw new Error(body.error || "Could not start a guest session");
          return body as { session: string };
        });
        if (cancelled) return;
        setSessionToken(guest.session);
        await refresh();
      } catch (error) {
        if (!cancelled) setNotice(error instanceof Error ? error.message : "Could not open CallDuel");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inCherry, refresh]);

  useEffect(() => {
    if (!inCherry || !isReady || !launchToken) return;
    if (exchanged.current === launchToken) return;
    exchanged.current = launchToken;
    let cancelled = false;
    (async () => {
      try {
        setSessionToken(null);
        const response = await fetch("/api/auth/cherry", {
          method: "POST",
          headers: { authorization: `Bearer ${launchToken}` },
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Sign-in failed");
        if (cancelled) return;
        setSessionToken(body.session);
        await refresh();
      } catch (error) {
        if (!cancelled) setNotice(error instanceof Error ? error.message : "Sign-in failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inCherry, isReady, launchToken, refresh]);

  const cherryNotice =
    inCherry && cherryError ? "Cherry did not finish signing you in. Close the app and open it again." : null;
  const shownNotice = notice ?? cherryNotice;
  const showSkeleton = !user && !shownNotice;

  useEffect(() => {
    if (!user || !linkedId || openedLink.current === linkedId) return;
    openedLink.current = linkedId;
    api<{ duel: DuelView }>(`/api/duels/${linkedId}`)
      .then((body) => {
        adoptDuel(body.duel);
        setScreen("duel");
      })
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Duel not found"));
  }, [user, linkedId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (screen !== "duel" || !active) return;
    const duelId = active.id;
    const timer = window.setInterval(() => {
      api<{ duel: DuelView }>(`/api/duels/${duelId}`)
        .then((body) => {
          if (viewingDuelId.current !== duelId || body.duel.id !== duelId) return;
          adoptDuel(body.duel);
          if (body.duel.status === "done" && refreshedDone.current !== body.duel.id) {
            refreshedDone.current = body.duel.id;
            void refresh();
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
    }, [screen, active, refresh]);

  useEffect(() => {
    applyVisibleAppHeight();
    const onResize = () => applyVisibleAppHeight();
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("scroll", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("scroll", onResize);
    };
  }, [inTelegram]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [screen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let startX = 0;
    let startY = 0;
    let startTop = 0;
    let tracking = false;
    let manual = false;
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      startTop = el.scrollTop;
      tracking = true;
      manual = false;
    };
    const onMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      if (el.scrollHeight <= el.clientHeight + 1) return;
      const deltaX = event.touches[0].clientX - startX;
      const delta = startY - event.touches[0].clientY;
      if (Math.abs(delta) < 2 || Math.abs(delta) < Math.abs(deltaX)) return;
      if (!manual && Math.abs(el.scrollTop - startTop) > 1) return;
      manual = true;
      const next = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, startTop + delta));
      el.scrollTop = next;
      if (event.cancelable) event.preventDefault();
    };
    const onEnd = () => {
      tracking = false;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [blocked, user]);

  const telegramInset = inTelegram ? telegramApp()?.contentSafeAreaInset ?? telegramApp()?.safeAreaInset : undefined;
  const showNav = Boolean(user) && screen !== "play";
  const insetBottom = telegramInset?.bottom ?? display.safeArea?.bottom ?? 0;
  const pad = {
    paddingTop: telegramInset ? telegramInset.top + 12 : display.safeArea ? display.safeArea.top + 12 : undefined,
    paddingRight: telegramInset ? telegramInset.right + 16 : display.safeArea ? display.safeArea.right + 16 : undefined,
    paddingLeft: telegramInset ? telegramInset.left + 16 : display.safeArea ? display.safeArea.left + 16 : undefined,
  };
  const scrollPad = { paddingBottom: showNav ? 20 : 20 + insetBottom };

  async function startPractice() {
    setNotice(null);
    const body = await api<{ duel: DuelView }>("/api/duels", { method: "POST", body: JSON.stringify({ practice: true, gameType: rail === "all" ? "targets" : rail }) });
    adoptDuel(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("play");
  }

  function rankedAmount(): number | null {
    return inTelegram ? parseStakeAmount("ton", entryAmount) : parseEntryAmount(entryAmount);
  }

  function rankedAmountError(amount: number | null): string | null {
    if (inTelegram) {
      const bounds = telegramStakeBounds("ton");
      if (amount === null || amount < bounds.min) {
        return `Ranked entry must be at least ${formatStake(bounds.min, "ton")}.`;
      }
      return null;
    }
    if (amount === null || amount < rankedMin || amount > rankedMax) {
      return `Ranked entry must be between ${rhive(rankedMin)} and ${rhive(rankedMax)}.`;
    }
    return null;
  }

  async function startDuel(paid: boolean) {
    setNotice(null);
    if (paid && !ageOk) {
      setNotice(copy.age);
      return;
    }
    if (paid) await api("/api/age", { method: "POST", body: JSON.stringify({ confirmed: true }) });
    const amount = paid ? rankedAmount() : 0;
    const amountError = paid ? rankedAmountError(amount) : null;
    if (amountError) {
      setNotice(amountError);
      return;
    }
    const body = await api<{
      duel: DuelView;
      payment: { treasury: string; mint?: string; amountRhive: number; baseUnits: string; stakeAsset?: StakeAsset; decimals?: number; deposit?: boolean; memo?: string; payUrl?: string; qr?: string; tonAmount?: string } | null;
    }>("/api/duels", {
      method: "POST",
      body: JSON.stringify({
        paid,
        ageConfirmed: ageOk,
        entryAmountRhive: paid ? amount : 0,
        stakeAsset: paid && inTelegram ? "ton" : "rhive",
        gameType: rail === "all" ? "targets" : rail,
      }),
    });
    if (body.payment) {
      setPayNotice(null);
      setPay({
        duelId: body.duel.id,
        kind: "create",
        treasury: body.payment.treasury,
        amountRhive: body.payment.amountRhive,
        mint: body.payment.mint || tokenMint,
        decimals: body.payment.decimals ?? tokenDecimals,
        baseUnits: body.payment.baseUnits,
        stakeAsset: body.payment.stakeAsset ?? "rhive",
        deposit: body.payment.deposit,
        memo: body.payment.memo,
        payUrl: body.payment.payUrl,
        qr: body.payment.qr,
        tonAmount: body.payment.tonAmount,
      });
      adoptDuel(body.duel);
      return;
    }
    adoptDuel(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("duel");
    await refresh();
  }

  function openGroup() {
    const url = groupUrl || "https://t.me/+vwCr6Fpyous4ZGI8";
    if (inTelegram) telegramApp()?.openTelegramLink(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }

  async function findMatch(requested?: number) {
    setNotice(null);
    if (!ageOk) {
      setNotice(copy.age);
      return;
    }
    await api("/api/age", { method: "POST", body: JSON.stringify({ confirmed: true }) });
    const amount = requested ?? rankedAmount();
    const amountError = rankedAmountError(amount);
    if (amountError || amount === null) {
      setNotice(amountError ?? "Enter a ranked entry.");
      return;
    }
    const body = await api<{
      duel: DuelView;
      payment: { treasury: string; mint?: string; amountRhive: number; baseUnits: string; stakeAsset?: StakeAsset; decimals?: number; deposit?: boolean; memo?: string; payUrl?: string; qr?: string; tonAmount?: string };
    }>("/api/duels/match", {
      method: "POST",
      body: JSON.stringify({ ageConfirmed: true, entryAmountRhive: amount, stakeAsset: inTelegram ? "ton" : "rhive", gameType: rail }),
    });
    setPayNotice(null);
    setPay({
      duelId: body.duel.id,
      kind: "join",
      treasury: body.payment.treasury,
      amountRhive: body.payment.amountRhive,
      mint: body.payment.mint || tokenMint,
      decimals: body.payment.decimals ?? tokenDecimals,
      baseUnits: body.payment.baseUnits,
      stakeAsset: body.payment.stakeAsset ?? "rhive",
      deposit: body.payment.deposit,
      memo: body.payment.memo,
      payUrl: body.payment.payUrl,
      qr: body.payment.qr,
      tonAmount: body.payment.tonAmount,
    });
    adoptDuel(body.duel);
  }

  async function showDeposit(duel: DuelView) {
    setNotice(null);
    const body = await api<{
      kind: "create" | "join";
      payment: { treasury: string; mint?: string; amountRhive: number; baseUnits: string; stakeAsset?: StakeAsset; decimals?: number; deposit?: boolean; memo?: string; payUrl?: string; qr?: string; tonAmount?: string };
    }>(`/api/duels/${duel.id}/deposit`);
    setPayNotice(null);
    setPay({
      duelId: duel.id,
      kind: body.kind,
      treasury: body.payment.treasury,
      amountRhive: body.payment.amountRhive,
      mint: body.payment.mint || tokenMint,
      decimals: body.payment.decimals ?? tokenDecimals,
      baseUnits: body.payment.baseUnits,
      stakeAsset: body.payment.stakeAsset ?? "ton",
      deposit: true,
      memo: body.payment.memo,
      payUrl: body.payment.payUrl,
      qr: body.payment.qr,
      tonAmount: body.payment.tonAmount,
    });
    adoptDuel(duel);
  }

  async function join(duel: DuelView) {
    setNotice(null);
    if (duel.entryAmountRhive > 0) {
      if (!ageOk) {
        setNotice(copy.age);
        return;
      }
      await api("/api/age", { method: "POST", body: JSON.stringify({ confirmed: true }) });
      const body = await api<{
        duel: DuelView;
        payment: { treasury: string; mint?: string; amountRhive: number; baseUnits: string; stakeAsset?: StakeAsset; decimals?: number; deposit?: boolean; memo?: string; payUrl?: string; qr?: string; tonAmount?: string };
      }>(`/api/duels/${duel.id}/reserve`, {
        method: "POST",
        body: JSON.stringify({ ageConfirmed: true }),
      });
      setPayNotice(null);
      setPay({
        duelId: body.duel.id,
        kind: "join",
        treasury: body.payment.treasury,
        amountRhive: body.payment.amountRhive,
        mint: body.payment.mint || tokenMint,
        decimals: body.payment.decimals ?? tokenDecimals,
        baseUnits: body.payment.baseUnits,
        stakeAsset: body.payment.stakeAsset ?? (inTelegram ? "ton" : "rhive"),
        deposit: body.payment.deposit,
        memo: body.payment.memo,
        payUrl: body.payment.payUrl,
        qr: body.payment.qr,
        tonAmount: body.payment.tonAmount,
      });
      adoptDuel(body.duel);
      return;
    }
    const body = await api<{ duel: DuelView }>(`/api/duels/${duel.id}/join`, { method: "POST", body: JSON.stringify({}) });
    adoptDuel(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("duel");
    await refresh();
  }

  async function shareDuel(duel: DuelView) {
    const route = `/duel/${duel.id}`;
    const url = inTelegram ? telegramDuelLink(duel.id) : `${window.location.origin}${route}`;
    if (inTelegram) {
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(duel.status === "done" ? "CallDuel result" : "CallDuel challenge")}`;
      telegramApp()?.openTelegramLink(shareUrl);
      return;
    }
    if (inCherry) {
      try {
        const result = await share({
          route,
          params: { duelId: duel.id, kind: duel.kind, status: duel.status },
          caption: duel.status === "done" ? "CallDuel result" : "CallDuel challenge",
          height: "tall",
          previewable: true,
        });
        if (!result.shared) setNotice("Share cancelled.");
        return;
      } catch {
        // Copy the deep link when the Cherry share sheet is unavailable.
      }
    }
    await navigator.clipboard.writeText(url);
    setNotice(copy.copied);
  }

  useEffect(() => {
    if (!pay?.deposit) return;
    let stopped = false;
    const check = async () => {
      try {
        const path = pay.kind === "join" ? `/api/duels/${pay.duelId}/join` : `/api/duels/${pay.duelId}/pay`;
        const body = await api<{ pending?: boolean; notice?: string; duel: DuelView | null }>(path, {
          method: "POST",
          body: JSON.stringify({ ageConfirmed: true }),
        });
        if (stopped) return;
        if (body.pending || !body.duel) {
          if (body.notice) setPayNotice(body.notice);
          return;
        }
        setPay(null);
        setPayNotice(null);
        adoptDuel(body.duel);
        openedLink.current = body.duel.id;
        window.history.replaceState(null, "", `/duel/${body.duel.id}`);
        setScreen("duel");
        await refresh();
      } catch (error) {
        if (!stopped) setPayNotice(error instanceof Error ? error.message : "Could not check the deposit.");
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 5000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [pay, refresh]);

  async function confirmPay() {
    if (!pay || pay.deposit) return;
    setPaying(true);
    setPayNotice(null);
    setNotice("Checking your SOL and $RHIVE balances.");
    try {
      const payerAddress = cherry?.paymentWallet || wallet.publicKey?.toBase58() || user?.paymentWallet;
      if (!payerAddress) throw new Error("The Cherry wallet is not ready yet.");
      const latest = await api<{ blockhash: string }>("/api/blockhash");
      const payer = new PublicKey(payerAddress);
      const payLabel = rhive(pay.amountRhive);
      const label = pay.kind === "join"
        ? `Join ranked duel: pay ${payLabel}`
        : `Enter ranked duel: pay ${payLabel}`;
      const treasuryOwner = new PublicKey(pay.treasury);
      const balance = await api<{ lamports: number; tokenAmount: string }>("/api/wallet-balance");
      const funding = rankedFundingMessage({
        lamports: balance.lamports,
        tokenAmount: balance.tokenAmount,
        baseUnits: pay.baseUnits,
        entryLabel: rhive(pay.amountRhive),
      });
      if (funding) {
        setPayNotice(funding);
        setNotice(funding);
        return;
      }
      const memo = new TransactionInstruction({
        keys: [],
        programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
        data: Buffer.from(`callduel:entry:${pay.duelId}`, "utf8"),
      });
      const build = () => {
        const mint = new PublicKey(pay.mint);
        const source = getAssociatedTokenAddressSync(mint, payer);
        const destination = getAssociatedTokenAddressSync(mint, treasuryOwner);
        const transfer = createTransferCheckedInstruction(
          source,
          mint,
          destination,
          payer,
          BigInt(pay.baseUnits),
          pay.decimals,
        );
        const ix = withAppReference(transfer, APP_ID);
        return new Transaction({ feePayer: payer, recentBlockhash: latest.blockhash }).add(ix, memo);
      };
      let signature: string;
      try {
        signature = await withTransactionLabel(label, () => wallet.sendTransaction(build(), connection));
      } catch (error) {
        const message = walletErrorMessage(error);
        if (message.includes("wallet changed")) {
          setPayNotice(message);
          setNotice(message);
          return;
        }
        throw error;
      }
      const path = pay.kind === "join" ? `/api/duels/${pay.duelId}/join` : `/api/duels/${pay.duelId}/pay`;
      const body = await api<{ duel: DuelView }>(path, {
        method: "POST",
        body: JSON.stringify({ signature, ageConfirmed: true }),
      });
      setPay(null);
      adoptDuel(body.duel);
      openedLink.current = body.duel.id;
      window.history.replaceState(null, "", `/duel/${body.duel.id}`);
      setScreen("duel");
      await refresh();
    } catch (error) {
      const message = walletErrorMessage(error);
      setPayNotice(message);
      setNotice(message);
    } finally {
      setPaying(false);
    }
  }

  const safeClass = "app-shell mx-auto flex w-full max-w-[430px] flex-col overflow-hidden px-3";
  const liveCount = mine.filter((duel) => duel.status === "live" || duel.status === "open").length + open.length;
  const streakSource = active && (active.status === "done" || active.status === "payout_pending" || active.status === "paying" || active.status === "settling")
    ? mine.some((duel) => duel.id === active.id)
      ? mine.map((duel) => (duel.id === active.id ? active : duel))
      : [active, ...mine]
    : mine;
  const streak = user ? winStreak(streakSource, user.userKey) : 0;
  const rival = active ? (active.youAreCreator ? active.opponent : active.creator) : null;
  const currentStreak = streak;
  const opponentHandle = rival?.handle ? `@${rival.handle}` : (rival?.displayName ?? "Opponent");
  const duelFinished = Boolean(active && (active.status === "done" || active.status === "payout_pending" || active.status === "paying" || active.status === "settling"));
  const resultOutcome =
    !user || !active || !active.participating
      ? null
      : active.kind === "practice" && active.status === "done" && active.yourMs !== null
        ? "complete"
        : duelFinished && active.yourMs !== null && active.theirMs !== null
          ? active.unfinished
            ? "none"
            : active.winnerKey === user.userKey
              ? "victory"
              : active.winnerKey
                ? "defeat"
                : active.tie || active.status === "done"
                  ? "tie"
                  : null
          : null;
  const winResultId = resultOutcome && (screen === "duel" || screen === "play") ? active?.id ?? null : null;
  if (winResultId !== seenWinId) {
    setSeenWinId(winResultId);
    setDidWin(winResultId !== null);
  }

  function handleShareToCherry() {
    if (!active) return;
    void shareDuel(active).catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Share failed"));
  }

  function handleRematch() {
    if (!active) return;
    setDidWin(false);
    void startDuel(active.kind === "ranked").catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Rematch failed"));
  }

  function openDuel(duel: DuelView) {
    adoptDuel(duel);
    openedLink.current = duel.id;
    window.history.replaceState(null, "", `/duel/${duel.id}`);
    setScreen(duel.yourMs === null && (duel.status === "live" || duel.status === "practice") && duel.participating ? "play" : "duel");
  }

  function goTab(next: Screen) {
    setNotice(null);
    window.history.replaceState(null, "", "/");
    setScreen(next);
    void refresh();
  }

  useEffect(() => {
    const telegram = inTelegram ? telegramApp() : null;
    if (!telegram) return;
    const onBack = () => {
      setNotice(null);
      window.history.replaceState(null, "", "/");
      setScreen("home");
      void refresh();
    };
    if (screen === "home") telegram.BackButton.hide();
    else {
      telegram.BackButton.show();
      telegram.BackButton.onClick(onBack);
    }
    return () => telegram.BackButton.offClick(onBack);
  }, [inTelegram, screen, refresh]);

  if (blocked) {
    return (
      <main className={safeClass} style={pad}>
        <h1 className="font-display pt-6 text-2xl font-bold">{copy.blockedTitle}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{copy.blockedBody}</p>
      </main>
    );
  }

  return (
    <main
      className={`${safeClass} pt-[max(8px,env(safe-area-inset-top))]`}
      style={pad}
    >
      <div ref={scrollRef} className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain" style={scrollPad}>
      <header className="sticky top-0 z-30 -mx-3 mb-3 border-b border-white/8 bg-[#07090d]/88 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/callduel-mark.png" alt="" width={32} height={32} className="size-8 shrink-0" />
          <p className="font-display text-[15px] font-bold tracking-[0.14em]">
            <span className="text-white">CALL</span>
            <span className="text-lime">DUEL</span>
          </p>
          <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="live-dot size-1.5 rounded-full bg-lime" />
            <span className="num text-cyan">{liveCount}</span>
            <span>live</span>
          </span>
          {user && (
            <button type="button" className="glass flex min-h-11 max-w-[42%] items-center gap-1.5 rounded-full px-1.5 py-1" onClick={() => goTab("profile")}>
              <Avatar url={user.avatarUrl} name={user.displayName} tone="lime" size="sm" />
              <span className="min-w-0 truncate text-xs font-medium">{user.handle ? `@${user.handle}` : user.displayName}</span>
              <span className="num rounded-full bg-lime/15 px-1.5 text-[10px] font-bold text-lime">{streak}W</span>
            </button>
          )}
        </div>
      </header>

      {shownNotice && (
        <p
          role="status"
          className={
            didWin
              ? "glass rise fixed inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-[60] mx-auto max-w-[400px] px-3 py-2 text-sm"
              : "glass rise mb-3 px-3 py-2 text-sm"
          }
        >
          {shownNotice}
        </p>
      )}

      {showSkeleton ? (
        <HomeSkeleton label={copy.signingIn} />
      ) : !user ? null : screen === "play" && active ? (
        <GameStage
          copy={copy}
          duel={active}
          onDone={async (duel) => {
            adoptDuel(duel);
            setScreen("duel");
            setNotice(null);
            await refresh();
          }}
          onError={(message) => setNotice(message)}
          onLeave={() => goTab("home")}
        />
      ) : screen === "duel" && active ? (
        <DuelPanel
          duel={active}
          copy={copy}
          userKey={user.userKey}
          streak={streak}
          tick={nowTick}
          inTelegram={inTelegram}
          ageOk={ageOk}
          onAge={setAgeOk}
          onDeposit={() => void showDeposit(active).catch((e) => setNotice(e.message))}
          onPlay={() => setScreen("play")}
          onAccept={() => void join(active).catch((e) => setNotice(e.message))}
          shareLabel={inTelegram ? "Share to Telegram" : copy.share}
          onShare={() => void shareDuel(active).catch((e) => setNotice(e.message))}
          onRematch={handleRematch}
          onBack={() => goTab("home")}
          onCancel={async () => {
            try {
              await api(`/api/duels/${active.id}`, { method: "DELETE" });
              goTab("home");
            } catch (error) {
              setNotice(error instanceof Error ? error.message : "Could not cancel");
            }
          }}
        />
      ) : screen === "live" ? (
        <section className="rise flex flex-col gap-2">
          <SectionLabel>{copy.yourDuels}</SectionLabel>
          {mine.length === 0 ? <Empty text={copy.emptyMine} /> : mine.map((duel) => (
            <MatchCard key={duel.id} duel={duel} copy={copy} tick={nowTick} onOpen={() => openDuel(duel)} />
          ))}
        </section>
      ) : screen === "ranks" ? (
        <section className="rise flex flex-col gap-4">
          <ScoreList title={copy.leaderboard} empty={copy.emptyBoard} rows={leaders} onOpen={(id) => inCherry && navigate.userProfile(id)} />
          {friends.length > 0 && (
            <ScoreList title={copy.friends} empty={copy.emptyBoard} rows={friends} onOpen={(id) => inCherry && navigate.userProfile(id)} />
          )}
        </section>
      ) : screen === "players" ? (
        <section className="rise flex flex-col gap-3">
          <SectionLabel>Find players</SectionLabel>
          <p className="text-sm text-muted-foreground">These players are waiting for a duel in CallDuel. Free duels can be joined directly. Ranked players are matched at the same {inTelegram ? "TON" : "$RHIVE"} entry.</p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 accent-lime" checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} />
            {copy.age}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="cta-lime min-h-11 text-xs font-bold" onClick={() => { setMode("ranked"); setScreen("home"); }}>Ranked entry</button>
            <button type="button" className="glass min-h-11 text-xs font-bold text-cyan" onClick={openGroup}>Join group</button>
          </div>
          {players.length === 0 ? <Empty text="No players are waiting right now. Create a duel and they can find you." /> : players.map((player) => (
            <div key={player.duelId} className="glass flex items-center gap-3 p-3">
              <Avatar url={player.avatarUrl} name={player.displayName} tone="cyan" size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{player.displayName}</p>
                <p className="truncate text-[11px] text-muted-foreground">{player.handle ? `@${player.handle}` : "Player"} · {player.gameLabel} · {player.ranked ? (player.stakeAsset === "rhive" || !player.stakeAsset ? rhive(player.entryAmount) : formatStake(player.entryAmount, player.stakeAsset)) : "Free duel"}</p>
              </div>
              <button
                type="button"
                className="glass min-h-11 px-3 text-xs font-bold text-cyan"
                onClick={() => {
                  void api<{ duel: DuelView }>(`/api/duels/${player.duelId}`)
                    .then((body) => join(body.duel))
                    .catch((e: unknown) => setNotice(e instanceof Error ? e.message : "Could not join"));
                }}
              >
                {player.ranked ? "Find match" : "Join"}
              </button>
            </div>
          ))}
        </section>
      ) : screen === "profile" ? (
        <section className="rise glass flex flex-col gap-2 p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/callduel-logo.png" alt="CallDuel" width={72} height={72} className="mx-auto size-[72px]" loading="lazy" decoding="async" />
          <div className="flex items-center gap-3">
            <Avatar url={user.avatarUrl} name={user.displayName} tone="lime" />
            <div className="min-w-0">
              <p className="truncate font-display text-lg font-bold">{user.displayName}</p>
              <p className="truncate text-xs text-muted-foreground">{user.handle ? `@${user.handle}` : copy.profile}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Wins" value={String(user.wins)} />
            <Stat label="Losses" value={String(user.losses)} />
            <Stat label="Best" value={user.bestMs ? `${user.bestMs}` : "—"} suffix={user.bestMs ? "ms" : undefined} />
          </div>
          <div className="border border-white/8 px-3 py-2">
            <p className="text-[10px] tracking-wide text-muted-foreground uppercase">{copy.token}</p>
            <p className="font-display text-sm font-bold text-lime">{inTelegram ? "TON" : `$${TOKEN_SYMBOL}`}</p>
            <p className="num mt-1 break-all text-[11px] text-cyan">{inTelegram ? "Native TON" : tokenMint}</p>
            <p className="num mt-1 text-[11px] text-muted-foreground">{inTelegram ? "Entries shown in dollars" : `${tokenDecimals} decimals · Solana`}</p>
          </div>
          <p className="text-sm text-muted-foreground">{inTelegram ? "Ranked entry starts at $1. There is no maximum and no daily cap on a paying wallet." : copy.limits}</p>
          <p className="text-sm text-muted-foreground">{inTelegram ? "Reports about this app are handled within 72 hours." : copy.reports}</p>
          {inTelegram ? (
            <p className="text-sm text-muted-foreground">Signed in with Telegram. Practice and free duels are open. Ranked entry is a TON deposit, shown in dollars such as $3 TON. The winner is paid back in TON, and a tie refunds both deposits.</p>
          ) : !inCherry ? (
            <p className="text-sm text-muted-foreground">{copy.outside}</p>
          ) : null}
          {!inTelegram && <a className="inline-flex min-h-11 items-center text-sm text-cyan" href={TERMS_URL} target="_blank" rel="noreferrer">{copy.terms}</a>}
          {!inTelegram && <a className="inline-flex min-h-11 items-center text-sm text-cyan" href={PRIVACY_URL} target="_blank" rel="noreferrer">{copy.privacy}</a>}
          <div className="h-4" aria-hidden />
        </section>
      ) : (
        <section className="rise flex flex-1 flex-col gap-3">
          <div className="grid grid-cols-2 gap-1 glass p-1">
            <button
              type="button"
              className={`min-h-11 text-xs font-bold tracking-wide ${mode === "free" ? "bg-lime text-[#071000]" : "text-muted-foreground"}`}
              onClick={() => setMode("free")}
            >
              {copy.freeMode}
            </button>
            <button
              type="button"
              className={`min-h-11 text-xs font-bold tracking-wide ${mode === "ranked" ? "bg-cyan text-[#041016]" : "text-muted-foreground"}`}
              onClick={() => setMode("ranked")}
            >
              {copy.rankedMode} · <span className="num">{inTelegram ? formatStake(Number(entryAmount) || 0, "ton") : rhive(Number(entryAmount) || 0)}</span>
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              className={`min-h-11 shrink-0 px-3 text-[11px] font-bold tracking-wide ${rail === "all" ? "bg-lime text-[#071000]" : "glass text-muted-foreground"}`}
              onClick={() => setRail("all")}
            >
              All
            </button>
            {GAME_TYPES.map((id) => {
              const game = GAMES[id];
              const selected = rail === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={!game.enabled}
                  className={`min-h-11 shrink-0 px-3 text-[11px] font-bold tracking-wide ${selected ? "bg-cyan text-[#041016]" : "glass text-muted-foreground"} ${game.enabled ? "" : "opacity-50"}`}
                  onClick={() => game.enabled && setRail(id)}
                >
                  {game.shortLabel}{game.enabled ? "" : " · Soon"}
                </button>
              );
            })}
          </div>
          {mode === "ranked" && (
            <div className="glass flex flex-col gap-2 p-2">
              <p className="text-[10px] font-bold tracking-[0.14em] text-muted-foreground uppercase">Entry amount</p>
              <div className="grid grid-cols-4 gap-1">
                {(inTelegram ? TON_USD_PRESETS : RHIVE_PRESETS.filter((preset) => preset >= rankedMin && preset <= rankedMax)).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`num min-h-11 text-xs font-bold ${Number(entryAmount) === preset ? "bg-cyan text-[#041016]" : "text-cyan"}`}
                    onClick={() => setEntryAmount(String(preset))}
                  >
                    {inTelegram ? `$${preset}` : preset}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Custom
                <input
                  inputMode="decimal"
                  className="num min-h-11 flex-1 border border-white/8 bg-transparent px-2 text-sm text-white"
                  value={entryAmount}
                  onChange={(event) => setEntryAmount(event.target.value)}
                />
                <span className="text-lime">{inTelegram ? "USD" : "$RHIVE"}</span>
              </label>
            </div>
          )}
          <button
            type="button"
            className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.16em]"
            onClick={() => void startDuel(mode === "ranked").catch((e) => setNotice(e.message))}
          >
            {copy.createDuel}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="glass min-h-11 text-xs font-bold tracking-wide text-cyan"
              onClick={() => {
                if (mode === "ranked") {
                  void findMatch().catch((e) => setNotice(e.message));
                  return;
                }
                const filtered = rail === "all" ? open : open.filter((duel) => duel.gameType === rail);
                const pool = filtered.length > 0 ? filtered : open;
                const next = pool[0];
                if (!next) {
                  setNotice(copy.noOpen);
                  return;
                }
                void join(next).catch((e) => setNotice(e.message));
              }}
            >
              {mode === "ranked" ? "Find match" : copy.quickJoin}
            </button>
            <button type="button" className="glass min-h-11 text-xs font-bold tracking-wide" onClick={() => void startPractice().catch((e) => setNotice(e.message))}>
              {copy.practice}
            </button>
          </div>
          {inTelegram && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="glass min-h-11 text-xs font-bold tracking-wide text-cyan" onClick={() => setScreen("players")}>Find players</button>
              <button type="button" className="glass min-h-11 text-xs font-bold tracking-wide" onClick={openGroup}>Join group</button>
            </div>
          )}
          <p className="text-[11px] leading-4 text-muted-foreground">
            {mode === "ranked" ? `${inTelegram ? "Each player deposits the dollar TON entry shown for that duel, such as $3 TON. The deposit address appears after you start or join. The winner receives the pot minus a 10% commission. A tie refunds both deposits." : copy.feeNote} ${paidOpen ? "" : copy.paidClosed}`.trim() : rail === "all" ? "Pick a game, then create a duel or practice." : GAMES[rail].tagline}
          </p>
          {(mode === "ranked" || open.some((duel) => duel.entryAmountRhive > 0)) && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 accent-lime" checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} />
              {copy.age}
            </label>
          )}

          {open.length > 0 && (
            <div className="overflow-hidden border-y border-white/8 py-1.5">
              <div className="flex gap-4 overflow-x-auto whitespace-nowrap text-[11px] text-muted-foreground">
                {open.map((duel) => (
                  <span key={duel.id} className="inline-flex items-center gap-1.5">
                    <span className="text-foreground">{duel.creator?.displayName ?? "Challenger"}</span>
                    <span className="text-cyan">VS</span>
                    <span>{copy.openSeat}</span>
                    <span className="num text-lime">{countdown(duel.expiresAt)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <SectionLabel>{copy.openDuels}</SectionLabel>
          {(rail === "all" ? open : open.filter((duel) => duel.gameType === rail)).length === 0 ? <Empty text={copy.emptyOpen} /> : (rail === "all" ? open : open.filter((duel) => duel.gameType === rail)).map((duel) => (
            <MatchCard
              key={duel.id}
              duel={duel}
              copy={copy}
              tick={nowTick}
              actionLabel={copy.accept}
              onOpen={() => openDuel(duel)}
              onAction={() => void join(duel).catch((e) => setNotice(e.message))}
            />
          ))}

          {!inTelegram && (
            <footer className="mt-auto flex flex-wrap gap-x-4 pt-2 text-[11px]">
              <a className="inline-flex min-h-11 items-center text-cyan" href={TERMS_URL} target="_blank" rel="noreferrer">{copy.terms}</a>
              <a className="inline-flex min-h-11 items-center text-cyan" href={PRIVACY_URL} target="_blank" rel="noreferrer">{copy.privacy}</a>
            </footer>
          )}
        </section>
      )}
      </div>

      {user && active && (
        <WinOverlay
          open={didWin}
          onClose={() => setDidWin(false)}
          onShare={handleShareToCherry}
          shareLabel={inTelegram ? "Share to Telegram" : "Share to Cherry Chat"}
          onRematch={handleRematch}
          logoSrc="/callduel-logo.png"
          scoreLabel={active.kind === "practice" ? formatGameScore(active.yourMs, active.scoreLabel) : `${formatGameScore(active.yourMs, active.scoreLabel)} – ${formatGameScore(active.theirMs, active.scoreLabel)}`}
          streak={currentStreak}
          opponentName={opponentHandle}
          outcome={resultOutcome ?? "victory"}
        />
      )}

      {showNav && (
        <nav
          className="relative z-40 -mx-3 shrink-0 border-t border-white/8 bg-[#07090d]/92 backdrop-blur-md"
          style={{ paddingBottom: `max(${insetBottom}px, env(safe-area-inset-bottom))` }}
        >
          <div className="mx-auto grid max-w-[430px] grid-cols-4">
            {([
              ["home", copy.arena],
              ["live", copy.live],
              ["ranks", copy.ranks],
              ["profile", copy.profile],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`min-h-12 text-xs font-bold tracking-wide ${screen === id || (id === "home" && screen === "duel") ? "text-lime" : "text-muted-foreground"}`}
                onClick={() => goTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      {pay && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 p-3">
          <div className="mx-auto flex min-h-full w-full max-w-[400px] items-end sm:items-center">
          <div className="glass max-h-[min(100%,calc(var(--app-height,100dvh)-1.5rem))] w-full overflow-y-auto overscroll-contain p-4">
            <h2 className="font-display text-lg font-bold">{pay.deposit ? `Deposit the ${pay.stakeAsset === "ton" ? "TON" : "SOL"} entry` : copy.confirmTitle}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{pay.deposit ? `Send the ${pay.stakeAsset === "ton" ? "TON amount" : "exact SOL amount"} to this duel deposit address. The app checks for the deposit and opens the duel when it arrives. The paying wallet receives the refund or the prize.` : copy.confirmBody}</p>
            {pay.deposit && pay.qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={pay.qr} alt={`${pay.stakeAsset === "ton" ? "TON" : "SOL"} deposit QR code`} width={240} height={240} className="mx-auto mt-3 bg-white p-2" />
            )}
            <ul className="num mt-3 space-y-1 text-sm">
              <li>You pay {pay.stakeAsset === "rhive" ? rhive(pay.amountRhive) : formatStake(pay.amountRhive, pay.stakeAsset)}</li>
              <li>Winner receives {pay.stakeAsset === "rhive" ? rhive(pay.amountRhive * 2 - Math.round(pay.amountRhive * 2 * 0.1 * 1_000_000) / 1_000_000) : formatStake(winnerStake(pay.amountRhive, pay.stakeAsset).winner, pay.stakeAsset)}</li>
              <li>Commission kept by CallDuel: {pay.stakeAsset === "rhive" ? rhive(Math.round(pay.amountRhive * 2 * 0.1 * 1_000_000) / 1_000_000) : formatStake(winnerStake(pay.amountRhive, pay.stakeAsset).commission, pay.stakeAsset)}</li>
            </ul>
            {pay.deposit && (
              <div className="mt-3 space-y-2 text-xs">
                <p className="text-muted-foreground">Deposit address</p>
                <p className="num break-all text-cyan">{pay.treasury}</p>
                <button type="button" className="glass min-h-11 w-full text-xs font-bold text-cyan" onClick={() => void navigator.clipboard.writeText(pay.treasury).then(() => setPayNotice("Address copied."))}>Copy address</button>
                {pay.payUrl && <a className="inline-flex min-h-11 items-center text-sm text-cyan" href={pay.payUrl}>{pay.stakeAsset === "ton" ? "Open in a TON wallet" : "Open in a Solana wallet"}</a>}
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">{pay.deposit ? pay.stakeAsset === "ton" ? `Send exactly ${pay.tonAmount ?? "the TON amount"} for this ${formatStake(pay.amountRhive, "ton")} entry. A smaller amount stays waiting until the rest arrives.` : `Send exactly ${formatStake(pay.amountRhive, "sol")} to this address.` : `You need ${rhive(pay.amountRhive)} and a small amount of SOL for the network fee.`}</p>
            {payNotice && <p role="status" className="mt-2 text-sm">{payNotice}</p>}
            {pay.deposit && !payNotice && <p role="status" className="mt-2 text-sm">Waiting for the {pay.stakeAsset === "ton" ? "TON" : "SOL"} deposit.</p>}
            <div className="mt-4 grid gap-2">
              {!pay.deposit && (
                <button type="button" className="cta-lime min-h-11 text-sm font-bold" disabled={paying} onClick={() => void confirmPay()}>
                  {copy.sign}
                </button>
              )}
              <button type="button" className="glass min-h-11 text-sm" disabled={paying} onClick={() => { setPay(null); setPayNotice(null); }}>
                {copy.back}
              </button>
            </div>
          </div>
          </div>
        </div>
      )}
    </main>
  );
}

function HomeSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div className="glass h-10" aria-hidden />
      <div className="glass h-12" aria-hidden />
      <div className="glass h-24" aria-hidden />
      <div className="glass h-24" aria-hidden />
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="font-display text-[11px] font-bold tracking-[0.16em] text-muted-foreground uppercase">{children}</h2>;
}

function Empty({ text }: { text: string }) {
  return <p className="glass px-3 py-3 text-sm text-muted-foreground">{text}</p>;
}

function Stat({ label, value, suffix }: { label: string; value: string; suffix?: string }) {
  return (
    <div className="border border-white/8 px-2 py-2">
      <p className="text-[10px] tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="num text-sm font-bold">{value}{suffix ? <span className="text-[10px] text-muted-foreground"> {suffix}</span> : null}</p>
    </div>
  );
}

function Avatar({ url, name, tone, size = "md" }: { url?: string | null; name: string; tone: "lime" | "cyan"; size?: "sm" | "md" }) {
  const dim = size === "sm" ? "size-7" : "size-10";
  if (url && /^https:\/\//i.test(url)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className={`${dim} rounded-full object-cover`} referrerPolicy="no-referrer" />
    );
  }
  return (
    <span className={`${dim} inline-flex items-center justify-center rounded-full text-[10px] font-bold ${tone === "lime" ? "bg-lime/15 text-lime" : "bg-cyan/15 text-cyan"}`}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function MatchCard({
  duel,
  copy,
  tick,
  actionLabel,
  onOpen,
  onAction,
}: {
  duel: DuelView;
  copy: ReturnType<typeof copyFor>;
  tick: number;
  actionLabel?: string;
  onOpen: () => void;
  onAction?: () => void;
}) {
  void tick;
  const left = remainingMs(duel.expiresAt);
  const urgent = duel.status === "open" && left !== null && left > 0 && left < 15 * 60_000;
  const challenger = duel.creator;
  const opponent = duel.opponent;
  return (
    <article className={`glass rise flex items-center gap-2 px-2.5 py-2 ${duel.status === "live" ? "glow-lime" : urgent ? "urgent" : ""}`}>
      <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" onClick={onOpen}>
        <Avatar url={challenger?.avatarUrl} name={challenger?.displayName ?? "C"} tone="cyan" size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold">{challenger?.displayName ?? "Challenger"}</span>
          <span className="num block text-[10px] text-muted-foreground">
            {duel.kind === "ranked" ? duelStakeLabel(duel) : duel.kind === "practice" ? copy.practice : copy.freeMode} · {duel.gameLabel}
          </span>
        </span>
        <span className="shrink-0 border border-white/10 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-cyan">{duel.gameLabel}</span>
        <span className="font-display text-[10px] font-bold tracking-widest">
          <span className="text-cyan">V</span>
          <span className="text-lime">S</span>
        </span>
        {opponent ? (
          <Avatar url={opponent.avatarUrl} name={opponent.displayName} tone="lime" size="sm" />
        ) : (
          <span className="inline-flex size-7 items-center justify-center rounded-full border border-dashed border-cyan/50 text-[9px] text-cyan">?</span>
        )}
        <span className={`num text-[11px] ${urgent ? "text-loss" : "text-cyan"}`}>{countdown(duel.expiresAt) ?? duel.status}</span>
      </button>
      {onAction && duel.status === "open" && (
        <button type="button" className="cta-lime min-h-11 px-2.5 text-[10px] font-bold tracking-wide" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </article>
  );
}

function ScoreList({
  title,
  empty,
  rows,
  onOpen,
}: {
  title: string;
  empty: string;
  rows: BoardRow[];
  onOpen: (id: string) => void;
}) {
  return (
    <section>
      <SectionLabel>{title}</SectionLabel>
      {rows.length === 0 ? (
        <Empty text={empty} />
      ) : (
        <ul className="mt-2 grid gap-1.5">
          {rows.map((row, index) => (
            <li key={row.userKey}>
              <button type="button" className="glass flex min-h-11 w-full items-center gap-2 px-2.5 text-left" onClick={() => onOpen(row.userKey)}>
                <span className="num w-5 text-xs text-muted-foreground">{index + 1}</span>
                <Avatar url={row.avatarUrl} name={row.displayName} tone={index === 0 ? "lime" : "cyan"} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm">{row.displayName}</span>
                <span className="num text-xs text-lime">{row.wins}W</span>
                <span className="num text-[11px] text-muted-foreground">{row.bestMs ? `${row.bestMs} ms` : "—"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DuelPanel({
  duel,
  copy,
  userKey,
  streak,
  tick,
  inTelegram,
  ageOk,
  onAge,
  onDeposit,
  onPlay,
  onAccept,
  onShare,
  shareLabel,
  onRematch,
  onBack,
  onCancel,
}: {
  duel: DuelView;
  copy: ReturnType<typeof copyFor>;
  userKey: string;
  streak: number;
  tick: number;
  inTelegram: boolean;
  ageOk: boolean;
  onAge: (next: boolean) => void;
  onDeposit: () => void;
  onPlay: () => void;
  onAccept: () => void;
  onShare: () => void;
  shareLabel: string;
  onRematch: () => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  void tick;
  const participant = duel.participating || duel.creatorKey === userKey || duel.opponentKey === userKey;
  const canPlay = participant && duel.yourMs === null && (duel.status === "live" || duel.status === "practice");
  const canAccept = !participant && duel.status === "open" && duel.entryAmountRhive <= 0;
  const finished = duel.status === "done" || duel.status === "payout_pending" || duel.status === "paying" || duel.status === "settling";
  const youLead = leadSide(duel);
  const left = remainingMs(duel.expiresAt);
  const urgent = duel.status === "open" && left !== null && left > 0 && left <= 10_000;
  const spread = duel.yourMs !== null && duel.theirMs !== null ? Math.abs(duel.yourMs - duel.theirMs) : null;
  const outcome = duel.unfinished ? "NO RESULT" : duel.tie ? "TIE" : duel.winnerKey === userKey ? "VICTORY" : participant ? "DEFEAT" : "RESULT";
  const outcomeClass = outcome === "VICTORY" ? "text-lime" : outcome === "DEFEAT" ? "text-loss" : "text-cyan";

  return (
    <section className="rise flex flex-col gap-3">
      <Scoreboard duel={duel} copy={copy} youLead={youLead} />
      {duel.kind === "ranked" && (
        <p className="num text-center text-sm font-bold text-lime">{duelStakeLabel(duel)} entry</p>
      )}
      {duel.status === "open" && (
        <p className={`num text-center text-3xl font-bold ${urgent ? "shake text-loss" : "text-cyan"}`}>
          {countdown(duel.expiresAt) ?? copy.waiting}
        </p>
      )}

      {finished && duel.kind !== "practice" && (
        <div className="glass stamp px-3 py-4 text-center">
          <p className={`font-display text-4xl font-bold tracking-[0.12em] ${outcomeClass}`}>{outcome}</p>
          <p className="num mt-2 text-3xl font-bold">{spread !== null ? formatGameScore(spread, duel.scoreLabel) : "—"}</p>
          <p className="text-[11px] tracking-wide text-muted-foreground uppercase">Spread</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {copy.you} {formatGameScore(duel.yourMs, duel.scoreLabel)} · {copy.rival} {formatGameScore(duel.theirMs, duel.scoreLabel)}
          </p>
          <p className="num mt-2 text-xs text-lime">{streak} win streak</p>
        </div>
      )}
      {duel.status === "done" && duel.kind === "practice" && duel.yourMs !== null && (
        <div className="glass stamp px-3 py-4 text-center">
          <p className="font-display text-sm font-bold tracking-[0.16em] text-cyan">PRACTICE</p>
          <p className="num mt-2 text-4xl font-bold text-lime">{formatGameScore(duel.yourMs, duel.scoreLabel)}</p>
        </div>
      )}
      {duel.status === "live" && duel.yourMs !== null && duel.theirMs === null && (
        <p className="text-sm text-muted-foreground">Your run is in. Waiting for your rival.</p>
      )}
      {(duel.status === "payout_pending" || duel.status === "paying" || duel.status === "settling") && (
        <p className="text-sm text-muted-foreground">The result is set. The payout will retry shortly.</p>
      )}
      {(duel.status === "expired" || duel.status === "refund_pending") && (
        <p className="text-sm text-muted-foreground">{copy.expired}</p>
      )}
      {duel.status === "cancelled" && <p className="text-sm text-muted-foreground">This duel was cancelled.</p>}
      {inTelegram && duel.youAreCreator && duel.status === "awaiting_payment" && (
        <button type="button" className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.14em]" onClick={onDeposit}>Show deposit address</button>
      )}
      {inTelegram && duel.youReserved && duel.status === "open" && duel.entryAmountRhive > 0 && (
        <button type="button" className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.14em]" onClick={onDeposit}>Show deposit address</button>
      )}

      {!participant && duel.status === "open" && duel.entryAmountRhive > 0 && !duel.youReserved && (
        <>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 accent-lime" checked={ageOk} onChange={(e) => onAge(e.target.checked)} />
            {copy.age}
          </label>
          <button type="button" className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.14em]" onClick={onAccept}>Join this duel</button>
        </>
      )}
      {canAccept && (
        <button type="button" className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.14em]" onClick={onAccept}>{copy.accept}</button>
      )}
      {canPlay && (
        <button type="button" className="cta-lime min-h-12 font-display text-sm font-bold tracking-[0.14em]" onClick={onPlay}>{copy.play}</button>
      )}
      {duel.status !== "practice" && (
        <button type="button" className="glass glow-cyan min-h-12 text-sm font-bold tracking-wide text-cyan" onClick={onShare}>{shareLabel}</button>
      )}
      {finished && (
        <button type="button" className="glass min-h-11 text-sm font-bold" onClick={onRematch}>
          {duel.kind === "practice" ? copy.newDuel : copy.rematch}
        </button>
      )}
      {duel.status === "cancelling" && (
        <p className="text-sm text-muted-foreground">Cancelling this duel and returning the entry.</p>
      )}
      {duel.youAreCreator && (duel.status === "open" || duel.status === "awaiting_payment" || duel.status === "cancelling") && (
        <button type="button" className="min-h-11 text-sm text-loss" onClick={onCancel}>{copy.cancel}</button>
      )}
      <button type="button" className="min-h-11 text-sm text-muted-foreground" onClick={onBack}>{copy.back}</button>
    </section>
  );
}

function leadSide(duel: DuelView) {
  if (duel.yourMs !== null && duel.theirMs !== null) {
    if (duel.yourMs === duel.theirMs) return 50;
    const youBetter = duel.lowerIsBetter === false ? duel.yourMs > duel.theirMs : duel.yourMs < duel.theirMs;
    return youBetter ? 68 : 32;
  }
  const yours = duel.yourHits ?? 0;
  const theirs = duel.theirHits ?? 0;
  if (yours === theirs) return 50;
  return yours > theirs ? 62 : 38;
}

function Scoreboard({ duel, copy, youLead }: { duel: DuelView; copy: ReturnType<typeof copyFor>; youLead: number }) {
  const you = duel.youAreCreator ? duel.creator : duel.opponent;
  const rival = duel.youAreCreator ? duel.opponent : duel.creator;
  return (
    <div className="glass p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Avatar url={you?.avatarUrl} name={you?.displayName ?? copy.you} tone="lime" size="sm" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-lime">{copy.you}</p>
            <p className="num text-[11px] text-muted-foreground">{duel.yourMs !== null ? formatGameScore(duel.yourMs, duel.scoreLabel) : `${duel.yourHits ?? 0}/10`}</p>
          </div>
        </div>
        <p className="font-display text-xs font-bold tracking-widest">
          <span className="text-lime">V</span>
          <span className="text-cyan">S</span>
        </p>
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 text-right">
            <p className="truncate text-xs font-bold text-cyan">{duel.kind === "practice" ? copy.practice : rival?.displayName ?? copy.openSeat}</p>
            <p className="num text-[11px] text-muted-foreground">{duel.kind === "practice" ? "solo" : duel.theirMs !== null ? formatGameScore(duel.theirMs, duel.scoreLabel) : duel.theirHits === null ? "hidden" : `${duel.theirHits}/10`}</p>
          </div>
          <Avatar url={rival?.avatarUrl} name={rival?.displayName ?? "?"} tone="cyan" size="sm" />
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden bg-white/8">
        <div className="h-full bg-linear-to-r from-lime to-cyan transition-[width] duration-300" style={{ width: `${youLead}%` }} />
      </div>
    </div>
  );
}

function GameStage({
  copy,
  duel,
  onDone,
  onError,
  onLeave,
}: {
  copy: ReturnType<typeof copyFor>;
  duel: DuelView;
  onDone: (duel: DuelView) => Promise<void>;
  onError: (message: string) => void;
  onLeave: () => void;
}) {
  const finish = async (next: { id: string }) => {
    try {
      const body = await api<{ duel: DuelView }>(`/api/duels/${next.id}`);
      await onDone(body.duel);
    } catch (error) {
      onError(error instanceof Error ? error.message : "The run finished, but the result could not be loaded.");
    }
  };
  useEffect(() => {
    let stopped = false;
    const timer = window.setInterval(() => {
      api<{ duel: DuelView }>(`/api/duels/${duel.id}`)
        .then((body) => {
          if (!stopped && body.duel.yourMs !== null) void finish({ id: duel.id });
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
    // finish closes over the latest handlers for this duel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duel.id]);
  if (duel.gameType === "reaction") return <ReactionDuel duelId={duel.id} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "number_sprint") return <NumberSprint duelId={duel.id} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "stop_timer") return <StopTimer duelId={duel.id} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "memory_grid") return <MemoryGrid duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "stroop") return <StroopReflex duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "math_blitz") return <MathBlitz duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "sequence") return <SequenceEcho duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "odd_one_out") return <OddOneOut duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  if (duel.gameType === "lane_dodger") return <LaneDodger duelId={duel.id} seed={duel.seed} onDone={finish} onError={onError} onLeave={onLeave} />;
  return <PlayRun copy={copy} duel={duel} onDone={onDone} onError={onError} onLeave={onLeave} />;
}

function PlayRun({
  copy,
  duel,
  onDone,
  onError,
  onLeave,
}: {
  copy: ReturnType<typeof copyFor>;
  duel: DuelView;
  onDone: (duel: DuelView) => Promise<void>;
  onError: (message: string) => void;
  onLeave: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [mask, setMask] = useState(0);
  const [targets, setTargets] = useState<{ x: number; y: number }[] | null>(null);
  const [missed, setMissed] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const started = useRef<number | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const onErrorRef = useRef(onError);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);
  const remaining = RUN_LIMIT_MS - elapsed;
  const finalSeconds = remaining <= 10_000;
  const clockClass = finalSeconds ? "shake text-loss" : elapsed > 60_000 ? "text-lime" : "text-white";

  useEffect(() => {
    let cancelled = false;
    const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    async function claim() {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const body = await api<{ waitMs: number; hits: number; mask: number; targets: { x: number; y: number }[] | null }>(`/api/duels/${duel.id}/target`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        if (cancelled) return null;
        if (body.targets) return body;
        await sleep(Math.max(30, body.waitMs || 30));
      }
      throw new Error("The next target did not load.");
    }
    api<{ hits: number; waitMs: number }>(`/api/duels/${duel.id}/start`, { method: "POST", body: JSON.stringify({}) })
      .then(async (body) => {
        if (cancelled) return;
        started.current = performance.now();
        setIndex(body.hits ?? 0);
        if (body.waitMs > 0) await sleep(body.waitMs);
        const claimed = await claim();
        if (cancelled || !claimed) return;
        setIndex(claimed.hits ?? body.hits ?? 0);
        setMask(claimed.mask ?? 0);
        setTargets(claimed.targets);
        setReady(true);
      })
      .catch((error: unknown) => {
        if (!cancelled) onErrorRef.current(error instanceof Error ? error.message : "Could not start the run");
      });
    const timer = window.setInterval(() => {
      if (started.current !== null) setElapsed(performance.now() - started.current);
    }, 100);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [duel.id]);

  async function onPointer(event: React.PointerEvent<HTMLDivElement>) {
    if (!ready || !targets || busy.current || started.current === null) return;
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return;
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    busy.current = true;
    try {
      const body = await api<{
        ignored?: boolean;
        hit?: boolean;
        miss?: boolean;
        hits: number;
        mask?: number;
        waitMs?: number;
        targets: { x: number; y: number }[] | null;
        done?: boolean;
        duel: DuelView | null;
      }>(`/api/duels/${duel.id}/hit`, {
        method: "POST",
        body: JSON.stringify({ x, y }),
      });
      if (body.ignored) return;
      setIndex(body.hits);
      setMask(body.mask ?? 0);
      if (body.miss) {
        setMissed(true);
        window.setTimeout(() => setMissed(false), 280);
      }
      if (body.done) {
        setTargets(null);
        if (body.duel) await onDone(body.duel);
        else {
          const loaded = await api<{ duel: DuelView }>(`/api/duels/${duel.id}`);
          await onDone(loaded.duel);
        }
        return;
      }
      if (body.targets) {
        setTargets(body.targets);
        return;
      }
      setTargets(null);
      if (body.waitMs) await new Promise((resolve) => window.setTimeout(resolve, body.waitMs));
      const claimed = await api<{ targets: { x: number; y: number }[] | null; waitMs: number; hits: number; mask: number }>(`/api/duels/${duel.id}/target`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (claimed.targets) {
        setIndex(claimed.hits);
        setMask(claimed.mask ?? 0);
        setTargets(claimed.targets);
        return;
      }
      if (claimed.waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, claimed.waitMs));
      const again = await api<{ targets: { x: number; y: number }[] | null; hits: number; mask: number }>(`/api/duels/${duel.id}/target`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setIndex(again.hits);
      setMask(again.mask ?? 0);
      setTargets(again.targets);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not save the run");
    } finally {
      busy.current = false;
    }
  }

  const lead = leadSide({ ...duel, yourHits: index });
  return (
    <section className="flex flex-1 flex-col gap-2">
      <Scoreboard duel={{ ...duel, yourHits: index }} copy={copy} youLead={lead} />
      <p className={`num text-center text-4xl font-bold ${clockClass}`}>{ready ? formatRunClock(remaining) : "Starting…"}</p>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] tracking-wide text-muted-foreground">{missed ? "Miss · back to 0/10" : <>Tap all 3 · <span className="num">{index}/10</span></>}</p>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-cyan" onClick={onLeave}>{copy.back}</button>
      </div>
      <div
        ref={board}
        onPointerDown={(event) => void onPointer(event)}
        className="relative min-h-[min(420px,52dvh)] flex-1 touch-none overflow-hidden border border-white/8 bg-[#0b0f17]"
      >
        {(targets ?? []).map((target, slot) => (
          (mask & (1 << slot)) === 0 ? (
            <span
              key={`${target.x}-${target.y}-${slot}`}
              className="absolute size-11 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime shadow-[0_0_16px_rgb(163_255_18_/_55%)]"
              style={{ left: `${target.x}%`, top: `${target.y}%` }}
            />
          ) : null
        ))}
      </div>
    </section>
  );
}
