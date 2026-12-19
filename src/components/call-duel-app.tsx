"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { isInsideCherry } from "@cherrydotfun/miniapp-sdk";
import {
  applyCherryContextToDocument,
  useCherryApp,
  useCherryDisplayContext,
  useCherryMiniApp,
  useCherryBlink,
  useCherryNavigate,
  useCherryShare,
  useCherryUser,
} from "@cherrydotfun/miniapp-sdk/react";
import { withAppReference, withTransactionLabel } from "@cherrydotfun/miniapp-sdk/solana";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { APP_ID, PRIVACY_URL, STAKE_LAMPORTS, TERMS_URL } from "@/lib/cherry";
import { api, restoreSessionToken, setSessionToken } from "@/lib/api-client";
import { copyFor } from "@/lib/i18n";
import { targetsForSeed, type Tap } from "@/lib/game";
import { walletErrorMessage } from "@/lib/wallet-errors";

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
  seed: string | null;
  creatorKey: string;
  opponentKey: string | null;
  creatorMs: number | null;
  opponentMs: number | null;
  creatorHits: number | null;
  opponentHits: number | null;
  winnerKey: string | null;
  youAreCreator: boolean;
  yourMs: number | null;
  theirMs: number | null;
  yourHits: number | null;
  theirHits: number | null;
  winnerLamports: number;
  commissionLamports: number;
  expiresAt: string | null;
  durationLabel: string;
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

type Screen = "home" | "play" | "duel" | "settings";

function duelPathId(initialDuelId?: string) {
  if (initialDuelId) return initialDuelId;
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/duel\/([^/]+)/);
  return match?.[1] ?? null;
}

function countdown(expiresAt: string | null) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return "Expired";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`;
}

const sol = (lamports: number) => `${(lamports / 1_000_000_000).toFixed(2)} SOL`;

export function CallDuelApp({ initialDuelId }: { initialDuelId?: string }) {
  const inCherry = isInsideCherry();
  const { isReady, launchToken, error: cherryError } = useCherryMiniApp();
  const cherryUser = useCherryUser();
  const display = useCherryDisplayContext();
  const cherry = useCherryApp();
  const navigate = useCherryNavigate();
  const share = useCherryShare();
  const blink = useCherryBlink();
  const wallet = useWallet();
  const { connection } = useConnection();
  const copy = copyFor(display.locale);
  const exchanged = useRef<string | null>(null);

  const [booting, setBooting] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [user, setUser] = useState<UserView | null>(null);
  const [paidOpen, setPaidOpen] = useState(false);
  const [treasury, setTreasury] = useState<string | null>(null);
  const [open, setOpen] = useState<DuelView[]>([]);
  const [mine, setMine] = useState<DuelView[]>([]);
  const [leaders, setLeaders] = useState<BoardRow[]>([]);
  const [friends, setFriends] = useState<BoardRow[]>([]);
  const [screen, setScreen] = useState<Screen>("home");
  const [active, setActive] = useState<DuelView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ageOk, setAgeOk] = useState(false);
  const [pay, setPay] = useState<null | { duelId: string; kind: "create" | "join"; treasury: string }>(null);
  const [paying, setPaying] = useState(false);
  const [nowTick, setNowTick] = useState(0);
  const linkedId = blink?.route?.match(/\/duel\/([^/?]+)/)?.[1] || duelPathId(initialDuelId);
  const openedLink = useRef<string | null>(null);

  useEffect(() => {
    applyCherryContextToDocument({ locale: display.locale, colorScheme: display.colorScheme ?? "dark" });
    const theme = display.colorScheme === "light" ? "light" : "dark";
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.cherryTheme = theme;
  }, [display.locale, display.colorScheme]);

  const refresh = useCallback(async () => {
    const [me, duels, board] = await Promise.all([
      api<{ user: UserView; paidDuelsOpen: boolean; treasury: string | null }>("/api/me"),
      api<{ open: DuelView[]; mine: DuelView[] }>("/api/duels"),
      api<{ leaders: BoardRow[]; friends: BoardRow[] }>("/api/leaderboard"),
    ]);
    setUser(me.user);
    setPaidOpen(me.paidDuelsOpen);
    setTreasury(me.treasury);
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
          setBooting(false);
          return;
        }
        if (inCherry) return;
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
      } finally {
        if (!cancelled && !inCherry) setBooting(false);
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
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inCherry, isReady, launchToken, refresh]);

  const cherryNotice =
    inCherry && cherryError ? "Cherry did not finish signing you in. Close the app and open it again." : null;
  const shownNotice = notice ?? cherryNotice;
  const showSkeleton = (booting && !cherryError) || !user;

  useEffect(() => {
    if (!user || !linkedId || openedLink.current === linkedId) return;
    openedLink.current = linkedId;
    api<{ duel: DuelView }>(`/api/duels/${linkedId}`)
      .then((body) => {
        setActive(body.duel);
        setScreen("duel");
      })
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Duel not found"));
  }, [user, linkedId]);

  useEffect(() => {
    if (screen !== "duel" || !active) return;
    const timer = window.setInterval(() => {
      setNowTick((value) => value + 1);
      api<{ duel: DuelView }>(`/api/duels/${active.id}`)
        .then((body) => setActive(body.duel))
        .catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [screen, active]);

  const pad = {
    paddingTop: display.safeArea ? display.safeArea.top + 12 : undefined,
    paddingRight: display.safeArea ? display.safeArea.right + 16 : undefined,
    paddingBottom: display.safeArea ? display.safeArea.bottom + 16 : undefined,
    paddingLeft: display.safeArea ? display.safeArea.left + 16 : undefined,
  };

  const displayName = user?.displayName || cherryUser?.displayName || (inCherry && !isReady ? "" : user?.displayName);
  const avatar = user?.avatarUrl || cherryUser?.avatarUrl;

  async function startPractice() {
    setNotice(null);
    const body = await api<{ duel: DuelView }>("/api/duels", { method: "POST", body: JSON.stringify({ practice: true }) });
    setActive(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("play");
  }

  async function startDuel(paid: boolean) {
    setNotice(null);
    if (paid && !ageOk) {
      setNotice(copy.age);
      return;
    }
    const body = await api<{ duel: DuelView; payment: { treasury: string } | null }>("/api/duels", {
      method: "POST",
      body: JSON.stringify({ paid, ageConfirmed: ageOk }),
    });
    if (body.payment) {
      setPay({ duelId: body.duel.id, kind: "create", treasury: body.payment.treasury });
      setActive(body.duel);
      return;
    }
    setActive(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("duel");
    await refresh();
  }

  async function join(duel: DuelView) {
    setNotice(null);
    if (duel.stakeLamports > 0) {
      if (!ageOk) {
        setNotice(copy.age);
        return;
      }
      if (!treasury) {
        setNotice(copy.paidClosed);
        return;
      }
      setPay({ duelId: duel.id, kind: "join", treasury });
      setActive(duel);
      return;
    }
    const body = await api<{ duel: DuelView }>(`/api/duels/${duel.id}/join`, { method: "POST", body: JSON.stringify({}) });
    setActive(body.duel);
    openedLink.current = body.duel.id;
    window.history.replaceState(null, "", `/duel/${body.duel.id}`);
    setScreen("duel");
    await refresh();
  }

  async function shareDuel(duel: DuelView) {
    const route = `/duel/${duel.id}`;
    const url = `${window.location.origin}${route}`;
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

  async function confirmPay() {
    if (!pay) return;
    setPaying(true);
    setNotice(null);
    try {
      const payerAddress = cherry?.paymentWallet || wallet.publicKey?.toBase58() || user?.paymentWallet;
      if (!payerAddress) throw new Error("The Cherry wallet is not ready yet.");
      const latest = await api<{ blockhash: string }>("/api/blockhash");
      const payer = new PublicKey(payerAddress);
      const label = pay.kind === "join" ? "Join ranked duel: pay 0.02 SOL" : "Enter ranked duel: pay 0.02 SOL";
      const build = () => {
        const ix = withAppReference(
          SystemProgram.transfer({
            fromPubkey: payer,
            toPubkey: new PublicKey(pay.treasury),
            lamports: STAKE_LAMPORTS,
          }),
          APP_ID,
        );
        return new Transaction({ feePayer: payer, recentBlockhash: latest.blockhash }).add(ix);
      };
      let signature: string;
      try {
        signature = await withTransactionLabel(label, () => wallet.sendTransaction(build(), connection));
      } catch (error) {
        const message = walletErrorMessage(error);
        if (message.includes("wallet changed")) {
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
      setActive(body.duel);
      openedLink.current = body.duel.id;
      window.history.replaceState(null, "", `/duel/${body.duel.id}`);
      setScreen("duel");
      await refresh();
    } catch (error) {
      setNotice(walletErrorMessage(error));
    } finally {
      setPaying(false);
    }
  }

  const safeClass = "mx-auto flex min-h-dvh w-full max-w-[430px] flex-col px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))]";

  if (blocked) {
    return (
      <main className={safeClass} style={pad}>
        <h1 className="text-2xl font-semibold">{copy.blockedTitle}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{copy.blockedBody}</p>
      </main>
    );
  }

  return (
    <main className={safeClass} style={pad}>
      <header className="flex items-center gap-3 py-2">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt="" className="size-11 rounded-full object-cover" />
        ) : (
          <div className="size-11 rounded-full bg-muted" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{displayName || copy.loadingName}</p>
          <p className="truncate text-xs text-muted-foreground">
            {user?.handle ? `@${user.handle}` : inCherry ? "Signed in with Cherry" : copy.title}
          </p>
        </div>
        <Button variant="ghost" className="min-h-11 px-3" onClick={() => setScreen("settings")}>
          {copy.settings}
        </Button>
      </header>

      {shownNotice && (
        <p role="status" className="mb-3 rounded-xl bg-muted px-3 py-2 text-sm">
          {shownNotice}
        </p>
      )}

      {showSkeleton ? (
        <HomeSkeleton />
      ) : screen === "play" && active?.seed ? (
        <PlayRun
          seed={active.seed}
          copyHit={copy.hit}
          onHit={(hits) => {
            void api(`/api/duels/${active.id}/progress`, {
              method: "POST",
              body: JSON.stringify({ hits }),
            }).catch(() => undefined);
          }}
          onDone={async (taps, elapsedMs) => {
            const body = await api<{ duel: DuelView }>(`/api/duels/${active.id}/score`, {
              method: "POST",
              body: JSON.stringify({ taps, elapsedMs }),
            });
            setActive(body.duel);
            setScreen("duel");
            await refresh();
          }}
          onError={(message) => setNotice(message)}
        />
      ) : screen === "duel" && active ? (
        <DuelPanel
          duel={active}
          copy={copy}
          userKey={user.userKey}
          tick={nowTick}
          onPlay={() => setScreen("play")}
          onAccept={() => void join(active).catch((e) => setNotice(e.message))}
          onShare={() => void shareDuel(active).catch((e) => setNotice(e.message))}
          onRematch={() => void startDuel(active.kind === "ranked").catch((e) => setNotice(e.message))}
          onBack={() => {
            setNotice(null);
            window.history.replaceState(null, "", "/");
            setScreen("home");
            void refresh();
          }}
          onCancel={async () => {
            try {
              await api(`/api/duels/${active.id}`, { method: "DELETE" });
              window.history.replaceState(null, "", "/");
              setScreen("home");
              await refresh();
            } catch (error) {
              setNotice(error instanceof Error ? error.message : "Could not cancel");
            }
          }}
        />
      ) : screen === "settings" ? (
        <section className="flex flex-1 flex-col gap-3">
          <h1 className="text-xl font-semibold">{copy.settings}</h1>
          <p className="text-sm text-muted-foreground">{copy.limits}</p>
          <p className="text-sm text-muted-foreground">{copy.reports}</p>
          {!inCherry && <p className="text-sm text-muted-foreground">{copy.outside}</p>}
          <a className="inline-flex min-h-11 items-center text-sm underline" href={TERMS_URL} target="_blank" rel="noreferrer">
            {copy.terms}
          </a>
          <a className="inline-flex min-h-11 items-center text-sm underline" href={PRIVACY_URL} target="_blank" rel="noreferrer">
            {copy.privacy}
          </a>
          <Button variant="outline" className="min-h-11" onClick={() => setScreen("home")}>
            {copy.back}
          </Button>
        </section>
      ) : (
        <section className="flex flex-1 flex-col gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{copy.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{copy.tagline}</p>
          </div>
          <div className="grid gap-2">
            <Button className="min-h-11" onClick={() => void startPractice().catch((e) => setNotice(e.message))}>
              {copy.practice}
            </Button>
            <Button variant="secondary" className="min-h-11" onClick={() => void startDuel(false).catch((e) => setNotice(e.message))}>
              {copy.freeDuel}
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              disabled={!paidOpen}
              onClick={() => void startDuel(true).catch((e) => setNotice(e.message))}
            >
              {copy.rankedDuel}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{paidOpen ? copy.feeNote : copy.paidClosed}</p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} />
            {copy.age}
          </label>

          <Board title={copy.openDuels} empty={copy.emptyOpen} rows={open.map((duel) => (
            <li key={duel.id} className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-2">
              <button
                type="button"
                className="min-h-11 min-w-0 flex-1 text-left"
                onClick={() => {
                  setActive(duel);
                  openedLink.current = duel.id;
                  window.history.replaceState(null, "", `/duel/${duel.id}`);
                  setScreen("duel");
                }}
              >
                <span className="block truncate text-sm">{duel.creator?.displayName ?? "Challenger"}</span>
                <span className="block text-xs text-muted-foreground">
                  {duel.kind === "ranked" ? sol(duel.stakeLamports) : "Free"} · {duel.durationLabel} · {countdown(duel.expiresAt) ?? copy.waiting}
                </span>
              </button>
              <Button className="min-h-11" onClick={() => void join(duel).catch((e) => setNotice(e.message))}>{copy.accept}</Button>
            </li>
          ))} />

          <Board title={copy.yourDuels} empty={copy.emptyMine} rows={mine.map((duel) => (
            <li key={duel.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between rounded-xl bg-card px-3 py-2 text-left text-sm"
                onClick={() => {
                  setActive(duel);
                  openedLink.current = duel.id;
                  window.history.replaceState(null, "", `/duel/${duel.id}`);
                  setScreen(duel.yourMs === null && (duel.status === "live" || duel.status === "practice") ? "play" : "duel");
                }}
              >
                <span>{duel.kind} · {duel.status}</span>
                <span>{duel.yourMs !== null ? `${duel.yourMs} ms` : duel.status === "open" ? copy.waiting : copy.play}</span>
              </button>
            </li>
          ))} />

          <ScoreList title={copy.leaderboard} empty={copy.emptyBoard} rows={leaders} onOpen={(id) => inCherry && navigate.userProfile(id)} />
          {friends.length > 0 && (
            <ScoreList title={copy.friends} empty={copy.emptyBoard} rows={friends} onOpen={(id) => inCherry && navigate.userProfile(id)} />
          )}

          <footer className="mt-auto flex flex-wrap gap-x-4 pt-4 text-xs text-muted-foreground">
            <a className="inline-flex min-h-11 items-center underline" href={TERMS_URL} target="_blank" rel="noreferrer">{copy.terms}</a>
            <a className="inline-flex min-h-11 items-center underline" href={PRIVACY_URL} target="_blank" rel="noreferrer">{copy.privacy}</a>
          </footer>
        </section>
      )}

      {pay && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
          <div className="w-full max-w-[400px] rounded-2xl bg-card p-4 text-card-foreground shadow-lg">
            <h2 className="text-lg font-semibold">{copy.confirmTitle}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{copy.confirmBody}</p>
            <ul className="mt-3 space-y-1 text-sm">
              <li>You pay {sol(STAKE_LAMPORTS)}</li>
              <li>Winner receives {sol(STAKE_LAMPORTS * 2 - Math.floor(STAKE_LAMPORTS * 2 * 0.1))}</li>
              <li>Commission kept by CallDuel: {sol(Math.floor(STAKE_LAMPORTS * 2 * 0.1))}</li>
            </ul>
            <div className="mt-4 grid gap-2">
              <Button className="min-h-11" disabled={paying} onClick={() => void confirmPay()}>
                {copy.sign}
              </Button>
              <Button variant="outline" className="min-h-11" disabled={paying} onClick={() => setPay(null)}>
                {copy.back}
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      <div className="h-8 w-40 rounded-lg bg-muted" />
      <div className="h-4 w-64 rounded bg-muted" />
      <div className="h-11 rounded-lg bg-muted" />
      <div className="h-11 rounded-lg bg-muted" />
      <div className="h-11 rounded-lg bg-muted" />
      <div className="mt-2 h-24 rounded-xl bg-muted" />
      <div className="h-24 rounded-xl bg-muted" />
    </div>
  );
}

function Board({ title, empty, rows }: { title: string; empty: string; rows: React.ReactNode[] }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : <ul className="grid gap-2">{rows}</ul>}
    </section>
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
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li key={row.userKey}>
              <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-card px-3 py-2 text-left" onClick={() => onOpen(row.userKey)}>
                <span className="min-w-0 flex-1 truncate text-sm">{row.displayName}</span>
                <Badge variant="secondary">{row.wins} W</Badge>
                <span className="text-xs text-muted-foreground">{row.bestMs ? `${row.bestMs} ms` : "—"}</span>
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
  tick,
  onPlay,
  onAccept,
  onShare,
  onRematch,
  onBack,
  onCancel,
}: {
  duel: DuelView;
  copy: ReturnType<typeof copyFor>;
  userKey: string;
  tick: number;
  onPlay: () => void;
  onAccept: () => void;
  onShare: () => void;
  onRematch: () => void;
  onBack: () => void;
  onCancel: () => void;
}) {
  void tick;
  const participant = duel.creatorKey === userKey || duel.opponentKey === userKey;
  const canPlay = participant && duel.yourMs === null && (duel.status === "live" || duel.status === "practice");
  const canAccept = !participant && duel.status === "open";
  const finished = duel.status === "done" || duel.status === "payout_pending";
  const challenger = duel.creator;
  return (
    <section className="flex flex-col gap-3">
      <div className="rounded-2xl bg-card p-4">
        <div className="flex items-center gap-3">
          {challenger?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={challenger.avatarUrl} alt="" className="size-11 rounded-full object-cover" />
          ) : (
            <div className="size-11 rounded-full bg-muted" />
          )}
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{challenger?.displayName ?? "Challenger"}</p>
            <p className="truncate text-xs text-muted-foreground">
              {challenger?.handle ? `@${challenger.handle}` : duel.kind} · {duel.durationLabel}
            </p>
          </div>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {duel.kind === "ranked" ? `${sol(duel.stakeLamports)} entry` : duel.kind === "practice" ? copy.practice : "Free skill duel"}
          {duel.status === "open" && countdown(duel.expiresAt) ? ` · ${countdown(duel.expiresAt)}` : ""}
        </p>
        {duel.status === "live" && (
          <p className="mt-2 text-sm">
            {copy.live}: {copy.you} {duel.yourHits ?? 0}/10 · {copy.rival} {duel.theirHits ?? 0}/10
          </p>
        )}
      </div>

      {(duel.yourMs !== null || duel.theirMs !== null || finished) && (
        <p className="text-sm text-muted-foreground">
          {copy.you}: {duel.yourMs !== null ? `${duel.yourMs} ms` : "—"} · {copy.rival}: {duel.theirMs !== null ? `${duel.theirMs} ms` : "—"}
        </p>
      )}

      {finished && duel.kind !== "practice" && (
        <p className="text-base font-semibold">
          {duel.tie ? copy.tie : duel.winnerKey === userKey ? copy.won : participant ? copy.lost : "Result"}
        </p>
      )}
      {duel.status === "done" && duel.kind === "practice" && duel.yourMs !== null && (
        <p className="text-base font-semibold">{duel.yourMs} ms</p>
      )}
      {duel.status === "live" && duel.yourMs !== null && duel.theirMs === null && (
        <p className="text-sm text-muted-foreground">Your run is in. Waiting for your rival.</p>
      )}
      {duel.status === "payout_pending" && (
        <p className="text-sm text-muted-foreground">The result is set. The payout will retry shortly.</p>
      )}
      {(duel.status === "expired" || duel.status === "refund_pending") && (
        <p className="text-sm text-muted-foreground">{copy.expired}</p>
      )}
      {duel.status === "cancelled" && <p className="text-sm text-muted-foreground">This duel was cancelled.</p>}

      {canAccept && (
        <Button className="min-h-11" onClick={onAccept}>{copy.accept}</Button>
      )}
      {canPlay && (
        <Button className="min-h-11" onClick={onPlay}>{copy.play}</Button>
      )}
      {duel.status !== "practice" && (
        <Button variant="secondary" className="min-h-11" onClick={onShare}>{copy.share}</Button>
      )}
      {finished && (
        <Button variant="outline" className="min-h-11" onClick={onRematch}>
          {duel.kind === "practice" ? copy.newDuel : copy.rematch}
        </Button>
      )}
      {duel.youAreCreator && (duel.status === "open" || duel.status === "awaiting_payment") && (
        <Button variant="outline" className="min-h-11" onClick={onCancel}>{copy.cancel}</Button>
      )}
      <Button variant="ghost" className="min-h-11" onClick={onBack}>{copy.back}</Button>
    </section>
  );
}

function PlayRun({
  seed,
  copyHit,
  onHit,
  onDone,
  onError,
}: {
  seed: string;
  copyHit: string;
  onHit: (hits: number) => void;
  onDone: (taps: Tap[], elapsedMs: number) => Promise<void>;
  onError: (message: string) => void;
}) {
  const targets = useMemo(() => targetsForSeed(seed), [seed]);
  const [index, setIndex] = useState(0);
  const started = useRef<number | null>(null);
  const taps = useRef<Tap[]>([]);
  const board = useRef<HTMLDivElement>(null);

  useEffect(() => {
    started.current = performance.now();
  }, []);

  async function onPointer(event: React.PointerEvent<HTMLDivElement>) {
    if (index >= targets.length || started.current === null) return;
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return;
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    const t = performance.now() - started.current;
    const target = targets[index];
    const hit = Math.hypot(x - target.x, y - target.y) <= 9;
    taps.current.push({ index: hit ? index : -1, x, y, t });
    if (!hit) return;
    const next = index + 1;
    setIndex(next);
    onHit(next);
    if (next === targets.length) {
      try {
        await onDone(taps.current, t);
      } catch (error) {
        onError(error instanceof Error ? error.message : "Could not save the run");
      }
    }
  }

  const target = targets[Math.min(index, targets.length - 1)];
  return (
    <section className="flex flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground">{copyHit} · {index}/{targets.length}</p>
      <div
        ref={board}
        onPointerDown={(event) => void onPointer(event)}
        className="relative min-h-[420px] flex-1 touch-none overflow-hidden rounded-2xl bg-card"
      >
        {index < targets.length && (
          <span
            className="absolute size-11 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary"
            style={{ left: `${target.x}%`, top: `${target.y}%` }}
          />
        )}
      </div>
    </section>
  );
}
