export type Copy = {
  title: string;
  tagline: string;
  practice: string;
  freeDuel: string;
  rankedDuel: string;
  openDuels: string;
  yourDuels: string;
  leaderboard: string;
  friends: string;
  settings: string;
  terms: string;
  privacy: string;
  emptyOpen: string;
  emptyMine: string;
  emptyBoard: string;
  waiting: string;
  play: string;
  join: string;
  cancel: string;
  score: string;
  you: string;
  rival: string;
  blockedTitle: string;
  blockedBody: string;
  paidClosed: string;
  feeNote: string;
  confirmTitle: string;
  confirmBody: string;
  age: string;
  sign: string;
  back: string;
  hit: string;
  reports: string;
  limits: string;
  token: string;
  outside: string;
  loadingName: string;
  signingIn: string;
  accept: string;
  share: string;
  rematch: string;
  newDuel: string;
  tie: string;
  won: string;
  lost: string;
  expired: string;
  copied: string;
  live: string;
  createDuel: string;
  quickJoin: string;
  arena: string;
  ranks: string;
  profile: string;
  openSeat: string;
  freeMode: string;
  rankedMode: string;
  noOpen: string;
};

const en: Copy = {
  title: "CallDuel",
  tagline: "Ten targets. Same board. Faster clean run wins.",
  practice: "Practice run",
  freeDuel: "Open a free duel",
  rankedDuel: "Open a ranked duel",
  openDuels: "Open duels",
  yourDuels: "Your duels",
  leaderboard: "Leaderboard",
  friends: "Friends",
  settings: "Settings",
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  emptyOpen: "No open duels yet. Start one and wait for a rival.",
  emptyMine: "You have not played a duel yet.",
  emptyBoard: "No scores yet. Finish a run to take the first line.",
  waiting: "Waiting for a rival",
  play: "Play your run",
  join: "Join",
  cancel: "Cancel",
  score: "Score",
  you: "You",
  rival: "Rival",
  blockedTitle: "CallDuel is not available here",
  blockedBody: "This app is not offered in Cuba, Iran, North Korea, or Sudan.",
  paidClosed: "Ranked duels open once the operator wallet is configured. Free duels and practice are ready now.",
  feeNote: "Each player pays the $RHIVE entry shown for that duel. The winner receives the pot minus a 10% commission, shown here before you sign. A tie refunds both entries. SOL is only used for the network fee.",
  confirmTitle: "Review this payment",
  confirmBody: "You are paying the entry for this ranked duel. Cherry will show the same amount on the wallet sheet.",
  age: "I am 18 or older",
  sign: "Ask wallet to sign",
  back: "Back",
  hit: "Tap the lit target",
  reports: "Reports about this app are handled within 72 hours. Reach the developer from the app page in Cherry.",
  limits: "Verified limit: up to $1,000 per transaction and $5,000 per wallet per day. No token approvals.",
  token: "Primary token",
  outside: "You are outside Cherry, so this visit is a guest session. Open CallDuel in Cherry to use your signed-in wallet.",
  loadingName: "Loading player",
  signingIn: "Signing you in…",
  accept: "Accept duel",
  share: "Share to Cherry Chat",
  rematch: "Rematch",
  newDuel: "New duel",
  tie: "Tie. Both runs matched.",
  won: "Winner",
  lost: "Rival wins",
  expired: "This challenge expired before anyone joined.",
  copied: "Duel link copied.",
  live: "Live",
  createDuel: "Create duel",
  quickJoin: "Quick join",
  arena: "Arena",
  ranks: "Ranks",
  profile: "Profile",
  openSeat: "Open seat",
  freeMode: "Free",
  rankedMode: "Ranked",
  noOpen: "No open duel to join. Create one and wait for a rival.",
};

const dictionaries: Record<string, Partial<Copy>> = {
  en,
  es: {
    title: "CallDuel",
    tagline: "Diez dianas. El mismo tablero. Gana la carrera limpia más rápida.",
    practice: "Práctica",
    freeDuel: "Abrir duelo gratis",
    rankedDuel: "Abrir duelo clasificado",
    openDuels: "Duelos abiertos",
    yourDuels: "Tus duelos",
    leaderboard: "Clasificación",
    friends: "Amigos",
    settings: "Ajustes",
    terms: "Términos del servicio",
    privacy: "Política de privacidad",
    emptyOpen: "Aún no hay duelos abiertos. Empieza uno y espera a un rival.",
    join: "Unirse",
    blockedTitle: "CallDuel no está disponible aquí",
    blockedBody: "Esta app no se ofrece en Cuba, Irán, Corea del Norte ni Sudán.",
    sign: "Pedir firma a la cartera",
    back: "Volver",
    outside: "Estás fuera de Cherry, así que esta visita es de invitado. Abre CallDuel en Cherry para usar tu cartera.",
  },
  ru: {
    tagline: "Десять целей. Одна доска. Побеждает более быстрый чистый забег.",
    practice: "Тренировка",
    freeDuel: "Открыть бесплатную дуэль",
    rankedDuel: "Открыть рейтинговую дуэль",
    openDuels: "Открытые дуэли",
    yourDuels: "Ваши дуэли",
    leaderboard: "Таблица",
    friends: "Друзья",
    settings: "Настройки",
    terms: "Условия использования",
    privacy: "Политика конфиденциальности",
    join: "Войти",
    blockedTitle: "CallDuel здесь недоступен",
    sign: "Запросить подпись кошелька",
    back: "Назад",
  },
  de: {
    tagline: "Zehn Ziele. Dasselbe Feld. Der schnellere saubere Lauf gewinnt.",
    practice: "Übung",
    freeDuel: "Freies Duell öffnen",
    rankedDuel: "Ranglistenduell öffnen",
    openDuels: "Offene Duelle",
    yourDuels: "Deine Duelle",
    leaderboard: "Bestenliste",
    settings: "Einstellungen",
    terms: "Nutzungsbedingungen",
    privacy: "Datenschutz",
    join: "Beitreten",
    sign: "Wallet um Signatur bitten",
    back: "Zurück",
  },
  fr: {
    tagline: "Dix cibles. Le même plateau. Le parcours propre le plus rapide gagne.",
    practice: "Entraînement",
    freeDuel: "Ouvrir un duel gratuit",
    rankedDuel: "Ouvrir un duel classé",
    openDuels: "Duels ouverts",
    yourDuels: "Vos duels",
    leaderboard: "Classement",
    settings: "Réglages",
    terms: "Conditions d'utilisation",
    privacy: "Politique de confidentialité",
    join: "Rejoindre",
    sign: "Demander la signature",
    back: "Retour",
  },
  id: {
    practice: "Latihan",
    freeDuel: "Buka duel gratis",
    rankedDuel: "Buka duel peringkat",
    openDuels: "Duel terbuka",
    leaderboard: "Papan skor",
    settings: "Pengaturan",
    terms: "Ketentuan Layanan",
    privacy: "Kebijakan Privasi",
    join: "Gabung",
    back: "Kembali",
  },
  vi: {
    practice: "Luyện tập",
    freeDuel: "Mở trận miễn phí",
    rankedDuel: "Mở trận xếp hạng",
    openDuels: "Trận đang mở",
    leaderboard: "Bảng xếp hạng",
    settings: "Cài đặt",
    terms: "Điều khoản dịch vụ",
    privacy: "Chính sách quyền riêng tư",
    join: "Tham gia",
    back: "Quay lại",
  },
  zh: {
    tagline: "十个目标，同一块板。更快的干净一局获胜。",
    practice: "练习",
    freeDuel: "开一局免费对决",
    rankedDuel: "开一局排位对决",
    openDuels: "公开对决",
    yourDuels: "你的对决",
    leaderboard: "排行榜",
    friends: "好友",
    settings: "设置",
    terms: "服务条款",
    privacy: "隐私政策",
    join: "加入",
    sign: "请钱包签名",
    back: "返回",
  },
  ja: {
    tagline: "ターゲットは10個。同じ盤面。より速いクリーンランが勝ち。",
    practice: "練習",
    freeDuel: "無料デュエルを開く",
    rankedDuel: "ランクデュエルを開く",
    openDuels: "公開デュエル",
    yourDuels: "あなたのデュエル",
    leaderboard: "ランキング",
    settings: "設定",
    terms: "利用規約",
    privacy: "プライバシーポリシー",
    join: "参加",
    back: "戻る",
  },
  ko: {
    tagline: "목표 열 개. 같은 판. 더 빠른 클린 런이 이깁니다.",
    practice: "연습",
    freeDuel: "무료 듀얼 열기",
    rankedDuel: "랭크 듀얼 열기",
    openDuels: "열린 듀얼",
    yourDuels: "내 듀얼",
    leaderboard: "리더보드",
    settings: "설정",
    terms: "서비스 약관",
    privacy: "개인정보 처리방침",
    join: "참가",
    back: "뒤로",
  },
};

export function copyFor(locale: string | null | undefined): Copy {
  const key = (locale ?? "en").slice(0, 2).toLowerCase();
  return { ...en, ...(dictionaries[key] ?? {}) };
}
