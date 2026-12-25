# CallDuel

CallDuel is a skill arcade. The default game is the ten-target duel, and the Arena also offers Speed Reaction, Number Sprint, Stop the Timer, Memory Matrix, Stroop Reflex, Quick Math Blitz, Sequence Echo, Odd One Out, and Dual-Lane Dodger. Both players get the same board for a game. Most games are won by the lower adjusted time. Dual-Lane Dodger is won by the higher score. Each player gets their own target sequence. Targets appear three at a time, and a group counts only when all three are hit. Ten clean groups finish the run. Missing any target in the group resets the run to 0/10. The finish time is the server clock from the moment the run starts, not a time reported by the player's device. The server withholds each group until a short reaction window has passed, then records the fetch and each hit itself. Practice times and free-duel wins do not set the ranked leaderboard. A rival's score stays hidden until both scores are in, in free duels and ranked duels. Play payloads do not include the duel seed. Reaction waits for the server to say the target is live, so the client is not told the delay in advance. Dodge only reveals barriers that are about to arrive, and a lane change counts only if it reached the server before the barrier arrived. Find match pairs a player with a waiting ranked duel at the same entry, including when only one opponent is waiting. A friend can also open the shared duel, or that waiting player, and join that duel directly. Two players can join from the same network. Each side still needs a different wallet, and the treasury wallet cannot pay an entry. An unfinished live duel is closed after 15 minutes with no winner; ranked entries are refunded. Practice and free duels need no payment. A Cherry ranked duel asks each player to pay the $RHIVE entry chosen for that duel. A Telegram ranked duel asks each player to deposit a TON entry shown in dollars, such as `$3 TON`. The winner receives the pot minus a 10% commission, and a tie refunds both entries. A ranked match only pairs players from the same app, at the same asset and amount. Cherry ranked play stays off until `DUEL_TREASURY_SECRET` is set. Telegram ranked play stays off until `TON_TREASURY_MNEMONIC` is set.

The Cherry token is $RHIVE (RaidHive), mint `63F3fcfyxN29bunho5QgB1vWpkwCCRQs2ToFYhwbjupx`, with 6 decimals on Solana. Cherry ranked entries, payouts, and refunds transfer $RHIVE. Telegram ranked entries, payouts, and refunds transfer TON. The Solana treasury wallet needs SOL for network fees and token-account rent. The TON treasury is the W5 address for `TON_TREASURY_MNEMONIC`, the same address Tonkeeper shows by default, and it needs a little TON for network fees.

The app is built to open inside Cherry or Telegram. Tapping Launch App in Cherry signs the player in from the Cherry launch token and connects their wallet. Inside Cherry, CallDuel has no profile header, no login screen, and no wallet-connect button. Inside Telegram, the bot asks the player to tap Start, then opens that player's own CallDuel screen. Ranked play shows a duel deposit address and QR code only after the player starts or joins a duel. The player sends the TON amount for that dollar entry to the address, and the app detects the deposit. CallDuel never asks for a recovery phrase, private key, wallet password, or one-time code.

## Run locally

```bash
npm install
env -u DATABASE_URL npm run dev -- -H 127.0.0.1 -p 43147
```

Open `http://127.0.0.1:43147`. Without `DATABASE_URL`, local data lives in `.pglite/`.

```bash
npm run build
env -u DATABASE_URL npm start -- -H 127.0.0.1 -p 43147
```

## Cherry

- App id: `1b2fad62-8c01-47f8-866f-e27846a0a9b0`
- Domain proof: `/.well-known/cherry-app.json`
- HTML responses send `Content-Security-Policy` with `frame-ancestors` for this origin, Cherry, and Telegram, and no `X-Frame-Options`.
- Inside Cherry, the launch token is exchanged once at `POST /api/auth/cherry`. The backend verifies it with `verifyLaunchToken` and keys the account by `cherry_id ?? sub`.
- The session token stays in memory and is sent as `Authorization: Bearer …`.
- Every user payment is labeled, stays under the verified Cherry limits of $1,000 per transaction and $5,000 per wallet per day, and carries the app reference key. When `RHIVE_EARNINGS_ADDRESS` is set, the 10% Cherry commission is sent to that Solana wallet after the winner is paid. Ties send no commission.

## Telegram

- Mini App: `https://t.me/CallDuelBot/CallDuel`
- The Mini App URL in BotFather must be `https://callduel1.vercel.app`.
- Visiting `@CallDuelBot` and sending `/start` replies with Start, Find players, and Join group. The chat menu button is also Start. Start opens the Mini App. Find players opens the waiting-player list. Join group opens the CallDuel group at `https://t.me/+vwCr6Fpyous4ZGI8`, or `TELEGRAM_GROUP_URL` when that variable is set.
- Players who opened the bot before the webhook was set can send `/start` again after the next Mini App visit. The host finishes webhook registration before `/api/access` returns, and pending `/start` messages are kept.
- The production host registers the bot webhook at `https://callduel1.vercel.app/api/telegram/webhook` when `/api/access` runs and `TELEGRAM_BOT_TOKEN` is set.
- HTML responses also allow Telegram to frame the app: `https://web.telegram.org`, `https://webk.telegram.org`, `https://webz.telegram.org`, and `https://telegram.org`.
- The Telegram WebApp SDK loads in the browser only. Inside Telegram the app calls `ready()` and `expand()`, then `POST /api/telegram/auth` verifies `Telegram.WebApp.initData` with `TELEGRAM_BOT_TOKEN` and keys the account by `tg:<telegram user id>`. Each Telegram player gets their own signed-in screen.
- A duel share opens `https://t.me/CallDuelBot/CallDuel?startapp=duel_<duel id>`. That start parameter opens the duel. Any other launch opens the lobby.
- Ranked entry in Telegram is TON, shown in dollars such as `$3 TON`. Telegram Mini Apps that use a blockchain must use TON. Cherry ranked entry stays $RHIVE. Telegram players only see Telegram duels. Cherry players only see Cherry duels and the $RHIVE leaderboard. Telegram screens do not show a deposit address in the lobby.
- Practice and free duels work from a Telegram sign-in. After a player starts or joins a ranked duel, CallDuel locks the TON amount for that dollar entry and shows that duel’s deposit address and QR code. The player sends that exact TON amount. The deposit screen scrolls, so the amount and address stay reachable above the QR code. A short deposit stays on that address until the rest arrives, and an unpaid short deposit is returned if the duel is cancelled. The deposit is swept to the TON treasury, and the paying wallet receives the refund or the prize. The winner still receives the pot minus a 10% commission, and a tie still refunds both deposits. When `TON_EARNINGS_ADDRESS` is set, that commission is sent to the earnings wallet after the winner is paid. The treasury keeps the player deposits until that payout or refund. Telegram ranked entries start at $1, with no maximum and no daily cap on a paying wallet.

Set `TELEGRAM_BOT_TOKEN` on the Vercel project, then redeploy. Do not put the token in the client or in the repository.

Optional environment:

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres. Required on the published host. |
| `SESSION_SECRET` | Optional. When unset, the app generates a session secret and stores it in the database. |
| `SOLANA_RPC_URL` | RPC for payment checks and payouts. Defaults to mainnet, and retries that public endpoint if it returns 403. |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | Optional RPC for the wallet adapter. Ranked balance checks use the app server, not the browser. |
| `DUEL_TREASURY_SECRET` | Base64 or JSON byte array of the operator keypair that receives Cherry ranked entries and pays Cherry winners. Cherry entries are $RHIVE. Keep SOL in this wallet for fees and rent. |
| `RHIVE_EARNINGS_ADDRESS` | Optional Solana wallet that receives the 10% Cherry commission after a ranked duel has a winner. Use a wallet you control, different from the treasury. That wallet’s $RHIVE balance is the Cherry commission you can withdraw. Ties send no commission. |
| `TON_TREASURY_MNEMONIC` | Recovery phrase for the Tonkeeper wallet that receives Telegram ranked deposits and pays winners and refunds. The app opens the address from that phrase that holds the TON, including a W5 address and a multichain phrase. Keep a little TON in this wallet for network fees. Do not withdraw player funds from this wallet. |
| `TON_EARNINGS_ADDRESS` | Optional TON address that receives the 10% commission after a ranked duel has a winner. Use a wallet you control, different from the treasury. That wallet’s balance is the commission you can withdraw. Ties send no commission. |
| `TONCENTER_API_KEY` | Optional TON Center API key for deposit checks and payouts. |
| `TONCENTER_ENDPOINT` | Optional TON Center JSON-RPC URL. Defaults to `https://toncenter.com/api/v2/jsonRPC`. |
| `TELEGRAM_BOT_TOKEN` | Bot token for `@CallDuelBot`. Required before Telegram Mini App sign-in can succeed. |
| `TELEGRAM_GROUP_URL` | Optional. Overrides the CallDuel group link. Defaults to `https://t.me/+vwCr6Fpyous4ZGI8`. |
| `RHIVE_MINT` | Optional. Server mint. Defaults to `63F3fcfyxN29bunho5QgB1vWpkwCCRQs2ToFYhwbjupx`. |
| `NEXT_PUBLIC_RHIVE_MINT` | Optional. Mint the wallet transaction uses. Set it to the same value as `RHIVE_MINT`. |
| `RANKED_ENTRY_RHIVE` | Optional default ranked entry. Defaults to `1000`. |
| `MIN_RANKED_ENTRY_RHIVE` | Optional minimum ranked entry. Defaults to `500`. |
| `MAX_RANKED_ENTRY_RHIVE` | Optional maximum ranked entry. Defaults to `5000`. |

After the app is deployed, add its URL in the Cherry Developer Portal, run the listing checks, and publish.

Terms and privacy are hosted by Cherry and linked in the app:

- https://portal.cherry.fun/legal/app_24c07e77259a/1b2fad62-8c01-47f8-866f-e27846a0a9b0/terms
- https://portal.cherry.fun/legal/app_24c07e77259a/1b2fad62-8c01-47f8-866f-e27846a0a9b0/privacy
