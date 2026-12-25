/**
 * NameCraft — Cloudflare Pages advanced-mode worker
 * POST /api/generate        {category, styles[], length, lang, keywords, exclude, count, ui}
 *                              → 8~10 naming results {ok, names:[{name, meaning, tags[]}], engine, provider, ms}
 *                              Free AI fallback chain:
 *                                1) Cloudflare Workers AI  @cf/meta/llama-3.3-70b-instruct-fp8-fast (REST token or AI binding)
 *                                2) Kilo AI Gateway        upstage/solar-mini-4-5-free (keyless)
 *                                3) Pollinations           text.pollinations.ai (keyless)
 *                                4) OVHcloud AI Endpoints  gpt-oss-120b (keyless)
 *                                5) Builtin syllable/root + style rule engine (always succeeds, instant)
 * POST /api/auth/signup|login {email, password} · POST /api/auth/logout · GET /api/auth/me · GET /api/trial
 *   → NAMECRAFT_KV user:<email> (PBKDF2-SHA256) + HMAC-SHA256 session token; guests: generate 2 per IP/day
 * POST /api/subscribe       {email, lang}                         → NAMECRAFT_KV sub:<email>
 * POST /api/sponsor-inquiry {company, email, area, message, lang} → NAMECRAFT_KV sponsor:<id>
 * GET  /api/health
 * Everything else is served from static assets (index.html, assets, manifest, sw, icons, og-image).
 */

import { createAdminSuite } from "./_lib/passkey-admin.js";

/* Passkey admin + VIP invite links (reusable module public/_lib/passkey-admin.js) */
const adminSuite = createAdminSuite({
  siteName: "NameCraft",
  rpId: "yjun-namecraft.pages.dev",
  origin: "https://yjun-namecraft.pages.dev",
  kvBinding: "NAMECRAFT_KV",
  cookiePrefix: "nc",
  setupTokenEnv: "ADMIN_SETUP_TOKEN",
  secretEnvs: ["ADMIN_SESSION_SECRET", "AUTH_SECRET"],
  vipPages: ["/", "/index.html"]
});

const ALLOWED = ["https://yjun-namecraft.pages.dev", "https://buriburiyj.github.io"];
const LOCAL_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const SITE_URL = "https://yjun-namecraft.pages.dev/";
const SPONSOR_EMAIL = "buriburiyejun@gmail.com";
const DEFAULT_ACCOUNT_ID = "0fec19519f94f0ce7252c655bc80a3dc";
const RATE_LIMIT = 45;
const SUB_RATE_LIMIT = 20;
const SPONSOR_RATE_LIMIT = 12;
const RATE_WINDOW_MS = 60000;
const TOTAL_BUDGET_MS = 21000;
const rateMap = new Map();
const subRateMap = new Map();
const sponsorRateMap = new Map();

function corsOrigin(request) {
  const origin = request.headers.get("Origin") || "";
  if (!origin) return "";
  if (ALLOWED.indexOf(origin) !== -1 || LOCAL_RE.test(origin)) return origin;
  return "";
}

function json(obj, status, origin) {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff"
  });
  if (origin) h.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(obj), { status: status || 200, headers: h });
}

function checkRate(ip, map, limit) {
  const store = map || rateMap;
  const max = limit || RATE_LIMIT;
  const now = Date.now();
  let arr = store.get(ip) || [];
  arr = arr.filter((t) => now - t < RATE_WINDOW_MS);
  if (arr.length >= max) { store.set(ip, arr); return false; }
  arr.push(now);
  store.set(ip, arr);
  if (store.size > 500) {
    for (const [k, v] of store) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) store.delete(k);
    }
  }
  return true;
}

function preflight(origin) {
  const h = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  });
  if (origin) h.set("Access-Control-Allow-Origin", origin);
  return new Response(null, { status: 204, headers: h });
}

function cleanText(value, maxLen) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, maxLen);
}

/* ================================================================== vocab (labels, tags) */

const CATEGORIES = {
  app: { ko: "서비스·앱", en: "App / Service" },
  youtube: { ko: "유튜브·채널", en: "YouTube / Channel" },
  game: { ko: "게임 닉네임", en: "Game nickname" },
  github: { ko: "GitHub·프로젝트", en: "GitHub / Project" },
  team: { ko: "팀·동아리", en: "Team / Club" },
  free: { ko: "자유 주제", en: "Anything" }
};

const STYLE_LABELS = {
  "short-en": { ko: "3~4글자 영어", en: "3–4 letter English" },
  "emotional-ko": { ko: "감성 한국어", en: "Emotional Korean" },
  "meme-1020": { ko: "1020 밈·병맛", en: "Gen-Z meme" },
  "pro-tech": { ko: "프로페셔널·테크", en: "Pro / Tech" },
  "compound": { ko: "두 단어 합성", en: "Two-word compound" },
  "fantasy-cyber": { ko: "판타지·사이버", en: "Fantasy / Cyber" }
};
const STYLE_KEYS = Object.keys(STYLE_LABELS);

const LENGTH_DESC = {
  short: { ko: "짧음 (영어 3~5글자, 한국어 2~3음절)", en: "Short (3–5 English letters, 2–3 Korean syllables)" },
  medium: { ko: "보통 (영어 5~9글자, 한국어 4~5음절)", en: "Medium (5–9 English letters, 4–5 Korean syllables)" },
  long: { ko: "김 (영어 8글자 이상, 한국어 6음절 이상)", en: "Long (8+ English letters, 6+ Korean syllables)" }
};

const LANG_DESC = {
  en: { ko: "영어", en: "English" },
  ko: { ko: "한국어", en: "Korean" },
  mixed: { ko: "혼합 (한국어+영어)", en: "Mixed (Korean + English)" }
};

const TAGS = {
  soft: { ko: "부드러운 발음", en: "soft sound" },
  sharp: { ko: "또렷한 발음", en: "crisp sound" },
  cute: { ko: "귀여움", en: "cute" },
  trendy: { ko: "트렌디", en: "trendy" },
  calm: { ko: "차분함", en: "calm" },
  bright: { ko: "밝음", en: "bright" },
  tech: { ko: "테크 감성", en: "techy" },
  bold: { ko: "강렬함", en: "bold" },
  fantasy: { ko: "판타지", en: "fantasy" },
  cyber: { ko: "사이버", en: "cyber" },
  funny: { ko: "웃김", en: "funny" },
  short: { ko: "짧고 기억 쉬움", en: "short & memorable" },
  easy: { ko: "부르기 쉬움", en: "easy to say" },
  unique: { ko: "독특함", en: "unique" },
  warm: { ko: "따뜻함", en: "warm" },
  cool: { ko: "쿨한", en: "cool" },
  pro: { ko: "신뢰감", en: "professional" },
  emotional: { ko: "감성적", en: "emotional" },
  playful: { ko: "장난스러움", en: "playful" },
  global: { ko: "글로벌 감각", en: "global feel" },
  korean: { ko: "한국어 감성", en: "Korean feel" },
  modern: { ko: "모던함", en: "modern" },
  dreamy: { ko: "몽환적", en: "dreamy" },
  strong: { ko: "강한 인상", en: "strong" }
};

/* ================================================================== seeding / rng helpers */

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(R, arr) { return arr[Math.floor(R() * arr.length)]; }

function shuffle(R, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

function countScript(name) {
  const hangul = (name.match(/[\uAC00-\uD7A3]/g) || []).length;
  const latin = (name.match(/[A-Za-z]/g) || []).length;
  const total = hangul + latin;
  return { hangul, latin, total };
}

function hasHangul(s) { return /[\uAC00-\uD7A3]/.test(s); }
function hasLatin(s) { return /[A-Za-z]/.test(s); }

/** length check by script of the candidate */
function passesLength(name, length) {
  const c = countScript(name);
  if (c.hangul > 0 && c.latin === 0) {
    if (length === "short") return c.hangul >= 2 && c.hangul <= 3;
    if (length === "medium") return c.hangul >= 4 && c.hangul <= 5;
    return c.hangul >= 6 && c.hangul <= 10;
  }
  if (c.latin > 0 && c.hangul === 0) {
    if (length === "short") return c.latin >= 3 && c.latin <= 6;
    if (length === "medium") return c.latin >= 5 && c.latin <= 9;
    return c.latin >= 8 && c.latin <= 16;
  }
  // mixed script
  if (length === "short") return c.total <= 5;
  if (length === "medium") return c.total >= 5 && c.total <= 9;
  return c.total >= 8 && c.total <= 14;
}

/** requested language compatibility for a candidate script */
function passesLang(name, lang) {
  const h = hasHangul(name), l = hasLatin(name);
  if (lang === "en") return l && !h;
  if (lang === "ko") return h && !l;
  return true; // mixed accepts everything
}

function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

function hasBatchim(word) {
  const s = String(word || "");
  if (!s) return false;
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 !== 0;
  return false;
}
function withJosa(word, a, b) { return word + (hasBatchim(word) ? a : b); }

const HANGUL_CHO = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
const HANGUL_JUNG = ["a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"];
const HANGUL_JONG = ["", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "p", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"];

function romanizeHangul(str) {
  let out = "";
  for (const ch of String(str)) {
    const c = ch.charCodeAt(0);
    if (c >= 0xAC00 && c <= 0xD7A3) {
      const idx = c - 0xAC00;
      const cho = Math.floor(idx / 588);
      const jung = Math.floor((idx % 588) / 28);
      const jong = idx % 28;
      out += HANGUL_CHO[cho] + HANGUL_JUNG[jung] + HANGUL_JONG[jong];
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out.replace(/[^a-z0-9]/g, "");
}

/* ================================================================== builtin dictionaries */

/* ---- short-en: 3–4 letters ---- */
const EN_SYL = [
  ["lu", "빛", "light", "soft"], ["mi", "미래", "future", "soft"], ["ra", "빛살", "ray", "bright"], ["so", "소리", "sound", "soft"],
  ["vi", "생기", "vibe", "bright"], ["ko", "코드", "code", "tech"], ["ze", "정점", "zenith", "sharp"], ["ri", "흐름", "flow", "soft"],
  ["te", "기술", "tech", "tech"], ["ne", "연결", "link", "soft"], ["pi", "픽셀", "pixel", "cute"], ["do", "도약", "leap", "bold"],
  ["mo", "모험", "quest", "bold"], ["yu", "유영", "glide", "soft"], ["ka", "불꽃", "spark", "sharp"], ["se", "씨앗", "seed", "warm"],
  ["no", "새벽", "dawn", "calm"], ["ha", "숨결", "breath", "soft"], ["ro", "항로", "route", "bold"], ["li", "결", "line", "soft"],
  ["ma", "마음", "heart", "warm"], ["to", "토닥", "pat", "warm"], ["va", "파동", "wave", "bright"], ["nu", "구름", "cloud", "soft"],
  ["yo", "빛깔", "hue", "bright"], ["su", "숲", "forest", "calm"], ["a", "새", "new", "bright"], ["e", "에너지", "energy", "bold"],
  ["o", "원", "circle", "soft"], ["on", "온기", "warmth", "warm"], ["ar", "별", "star", "dreamy"], ["el", "빛", "gleam", "bright"],
  ["ix", "킥", "kick", "sharp"], ["xo", "리듬", "beat", "trendy"], ["qi", "큐", "cue", "tech"], ["zy", "지그재그", "zig", "playful"],
  ["ny", "반짝", "twinkle", "cute"], ["by", "바이트", "byte", "tech"], ["fy", "펄스", "pulse", "tech"], ["ky", "반짝임", "glint", "cute"],
  ["ru", "루프", "loop", "tech"], ["wa", "물결", "ripple", "soft"], ["da", "달빛", "moonlight", "dreamy"], ["bo", "보물", "treasure", "warm"],
  ["co", "코어", "core", "tech"], ["de", "디자인", "design", "modern"], ["ai", "인공지능", "AI", "tech"], ["go", "전진", "go", "bold"]
];

const SHORT_EN_CURATED = [
  { name: "Nova", ko: "새로운 별 — 새로운 시작을 알리는 이름", en: "new star — a name that signals a fresh start", tags: ["bright", "short"] },
  { name: "Lux", ko: "빛 — 짧고 또렷한 빛의 이름", en: "light — a crisp little name for light", tags: ["bright", "sharp"] },
  { name: "Zen", ko: "선(禪) — 차분한 집중의 이름", en: "zen — a calm, focused little name", tags: ["calm", "short"] },
  { name: "Arc", ko: "호 — 도약하는 곡선의 이름", en: "an arc — a name for a rising curve", tags: ["bold", "short"] },
  { name: "Echo", ko: "메아리 — 오래 남는 울림", en: "echo — a sound that lingers", tags: ["soft", "cool"] },
  { name: "Aura", ko: "아우라 — 은은한 기운", en: "aura — a quiet glow around you", tags: ["dreamy", "soft"] },
  { name: "Onyx", ko: "흑요석 — 단단하고 세련된", en: "onyx — dark, solid and sleek", tags: ["pro", "cool"] },
  { name: "Rune", ko: "룬 문자 — 신비로운 부호", en: "rune — a mysterious glyph", tags: ["fantasy", "unique"] },
  { name: "Mint", ko: "민트 — 산뜻한 첫인상", en: "mint — a fresh first impression", tags: ["cute", "bright"] },
  { name: "Fern", ko: "고사리 — 초록의 잔잔함", en: "fern — quiet green", tags: ["calm", "warm"] },
  { name: "Wisp", ko: "아지랑이 — 가볍게 피어오르는", en: "wisp — a light drifting glow", tags: ["dreamy", "soft"] },
  { name: "Halo", ko: "후광 — 환한 테두리", en: "halo — a ring of light", tags: ["bright", "dreamy"] },
  { name: "Kite", ko: "연 — 바람을 타는", en: "kite — riding the wind", tags: ["playful", "bright"] },
  { name: "Pix", ko: "픽셀 — 장난스러운 한 점", en: "pixel — one playful dot", tags: ["cute", "tech"] },
  { name: "Orb", ko: "구슬 — 동그란 빛", en: "orb — a round glow", tags: ["soft", "unique"] },
  { name: "Vex", ko: "트릭 — 장난기 있는 도전", en: "a trickster — playful defiance", tags: ["playful", "sharp"] },
  { name: "Eon", ko: "영원 — 긴 시간", en: "eon — a long stretch of time", tags: ["cool", "unique"] },
  { name: "Yuzu", ko: "유자 — 상큼한 향", en: "yuzu — a zesty citrus", tags: ["cute", "bright"] },
  { name: "Koi", ko: "잉어 — 물결을 가르는", en: "koi — gliding through water", tags: ["calm", "cute"] },
  { name: "Aero", ko: "공기 — 가볍고 빠른", en: "air — light and fast", tags: ["cool", "tech"] },
  { name: "Lark", ko: "종달새 — 아침을 여는 노래", en: "lark — a song that opens the morning", tags: ["bright", "playful"] },
  { name: "Sage", ko: "세이지 — 지혜로운 풀", en: "sage — a wise herb", tags: ["calm", "pro"] },
  { name: "Byte", ko: "바이트 — 데이터 한 조각", en: "byte — one piece of data", tags: ["tech", "short"] },
  { name: "Dew", ko: "이슬 — 맑은 아침의 한 방울", en: "dew — a clear morning drop", tags: ["soft", "calm"] }
];

/* ---- emotional-ko ---- */
const EMOTIONAL_KO = [
  { name: "해밀", ko: "가을 걷어들이기 — 수확의 넉넉함", en: "harvest — an autumn full of plenty", tags: ["calm", "warm"] },
  { name: "다온", ko: "좋은 일이 오는 — 다가오는 행운", en: "good things coming — arriving luck", tags: ["warm", "bright"] },
  { name: "라온", ko: "즐거운 — 즐거움의 순우리말", en: "joyful — pure Korean for delight", tags: ["bright", "cute"] },
  { name: "여울", ko: "여울물 — 잔잔히 흐르는 물", en: "shallows — softly rushing water", tags: ["calm", "soft"] },
  { name: "별하", ko: "별같이 높이 — 별처럼 빛나길", en: "like a star — shine high", tags: ["dreamy", "bright"] },
  { name: "노을", ko: "해질녘 — 하루 끝의 붉은 빛", en: "sunset — the red glow at day's end", tags: ["emotional", "warm"] },
  { name: "아린", ko: "아리다 — 가슴이 아리도록 예쁜", en: "achingly pretty — tender and vivid", tags: ["emotional", "soft"] },
  { name: "서린", ko: "서리어 — 은은하게 맺힌", en: "gathered softly — lingering like dew", tags: ["calm", "emotional"] },
  { name: "가온", ko: "가운데 — 중심이 되는", en: "the center — the one in the middle", tags: ["warm", "calm"] },
  { name: "누리", ko: "세상 — 온 세상을 품는", en: "the whole world — embracing everything", tags: ["warm", "bright"] },
  { name: "도담", ko: "도담도담 — 씩씩하게 자란", en: "sturdy and bright — growing well", tags: ["cute", "bright"] },
  { name: "온유", ko: "온화하고 너그러운", en: "gentle and gracious", tags: ["calm", "warm"] },
  { name: "하람", ko: "하늘을 닮은 — 하늘이 내린", en: "sky-like — a gift from the sky", tags: ["bright", "dreamy"] },
  { name: "미리내", ko: "은하수 — 밤하늘의 강", en: "milky way — a river in the night sky", tags: ["dreamy", "emotional"] },
  { name: "온새미로", ko: "있는 그대로 — 자연 그대로", en: "as it is — naturally, untouched", tags: ["calm", "unique"] },
  { name: "초록비", ko: "초록빛 단비 — 싱그러운 비", en: "green rain — a fresh shower", tags: ["bright", "calm"] },
  { name: "봄날", ko: "봄의 하루 — 따뜻한 시작", en: "a spring day — a warm beginning", tags: ["warm", "bright"] },
  { name: "달빛", ko: "달의 빛 — 은은한 밤빛", en: "moonlight — a quiet night glow", tags: ["dreamy", "calm"] },
  { name: "구름", ko: "하늘을 떠도는 구름", en: "cloud — drifting across the sky", tags: ["soft", "calm"] },
  { name: "새벽", ko: "동트기 전 — 고요한 시작", en: "dawn — a quiet beginning", tags: ["calm", "dreamy"] },
  { name: "산들", ko: "산들바람 — 부드러운 바람", en: "breeze — a gentle wind", tags: ["soft", "calm"] },
  { name: "단비", ko: "가뭄 끝에 내리는 비 — 반가운 도움", en: "welcome rain — help after a dry spell", tags: ["warm", "bright"] },
  { name: "한결", ko: "한결같은 — 변함없는 마음", en: "steadfast — a constant heart", tags: ["calm", "warm"] },
  { name: "다솜", ko: "사랑 — 옛말 사랑", en: "love — an old Korean word for love", tags: ["warm", "emotional"] },
  { name: "꽃잎", ko: "꽃 한 조각 — 가벼운 설렘", en: "petal — a light flutter", tags: ["soft", "cute"] },
  { name: "물결", ko: "잔잔한 파도 — 흐르는 리듬", en: "ripple — a flowing rhythm", tags: ["calm", "soft"] },
  { name: "살랑", ko: "살랑살랑 — 가볍게 흔들리는", en: "swaying — a light rustle", tags: ["soft", "cute"] },
  { name: "반짝", ko: "반짝이는 — 짧은 빛", en: "sparkle — a quick glint", tags: ["bright", "cute"] },
  { name: "말랑", ko: "말랑말랑 — 부드러운 촉감", en: "soft and squishy — a tender touch", tags: ["cute", "soft"] },
  { name: "달빛서재", ko: "달빛 아래 책 읽는 방", en: "a moonlit reading room", tags: ["calm", "emotional"] },
  { name: "새벽산책", ko: "해 뜨기 전 조용한 산책", en: "a quiet walk before sunrise", tags: ["calm", "emotional"] },
  { name: "구름정원", ko: "구름 위의 작은 정원", en: "a little garden above the clouds", tags: ["dreamy", "soft"] },
  { name: "하늘편지", ko: "하늘에 띄우는 편지", en: "a letter sent to the sky", tags: ["emotional", "dreamy"] },
  { name: "바람의숲", ko: "바람이 머무는 숲", en: "a forest where the wind rests", tags: ["calm", "emotional"] },
  { name: "초록봄날", ko: "초록이 번지는 봄날", en: "a spring day turning green", tags: ["bright", "warm"] },
  { name: "은하수길", ko: "은하수를 따라 걷는 길", en: "a path along the milky way", tags: ["dreamy", "emotional"] },
  { name: "포근한밤", ko: "포근하게 덮이는 밤", en: "a cozy, enveloping night", tags: ["warm", "calm"] },
  { name: "별빛자리", ko: "별빛이 머무는 자리", en: "a seat where starlight rests", tags: ["dreamy", "bright"] }
];

const KO_SOFT_WORDS = [
  ["달빛", "moonlight"], ["별빛", "starlight"], ["햇살", "sunshine"], ["구름", "cloud"], ["새벽", "dawn"],
  ["노을", "sunset"], ["바람", "wind"], ["봄비", "spring rain"], ["하늘", "sky"], ["바다", "sea"],
  ["초록", "green"], ["은하", "galaxy"], ["다정", "tenderness"], ["포근", "coziness"], ["꿈결", "dream"],
  ["소담", "neatness"], ["여유", "ease"], ["산들", "breeze"], ["살랑", "sway"], ["반짝", "sparkle"],
  ["말랑", "softness"], ["고운", "grace"], ["한결", "steadfast"], ["다솜", "love"], ["꽃잎", "petal"],
  ["물결", "ripple"], ["종달", "lark"], ["반딧불", "firefly"], ["봄날", "spring day"], ["겨울숲", "winter forest"],
  ["여름밤", "summer night"], ["가을결", "autumn tone"], ["은하수", "milky way"], ["달팽이", "snail"], ["구슬", "bead"]
];
const KO_SOFT_SUFFIX = [
  ["결", "texture of"], ["담", "holding"], ["빛", "glow"], ["숲", "forest"], ["온", "warmth"],
  ["별", "star"], ["봄", "spring"], ["하", "like"], ["린", "soft ring"], ["아", "dear"],
  ["이", "friend"], ["님", "honored one"], ["길", "path"], ["뜰", "yard"], ["정원", "garden"],
  ["서재", "study"], ["이야기", "story"], ["노래", "song"], ["편지", "letter"], ["산책", "walk"]
];

/* ---- meme-1020 ---- */
const MEME_1020 = [
  { name: "뇌절방지", ko: "뇌절 금지 — 텐션 유지 장치", en: "no cringe — a hype keeper", tags: ["funny", "playful"] },
  { name: "갓생봇", ko: "갓생을 시키는 봇", en: "a bot that pushes you to live your best life", tags: ["funny", "trendy"] },
  { name: "존잼코더", ko: "존재 자체가 재밌는 코더", en: "a coder who is seriously fun", tags: ["funny", "tech"] },
  { name: "구독요정", ko: "구독을 부르는 요정", en: "a fairy that summons subscribers", tags: ["cute", "funny"] },
  { name: "도파민팩토리", ko: "도파민을 뿜는 공장", en: "a dopamine factory", tags: ["trendy", "bold"] },
  { name: "어쩔티비", ko: "어쩌라고의 클래식 밈", en: "the classic 'so what' meme", tags: ["funny", "trendy"] },
  { name: "킹받는집", ko: "킹받게 만드는 집", en: "a house that gets you riled up", tags: ["funny", "playful"] },
  { name: "레전드드립", ko: "전설의 한 줄 드립", en: "a legendary one-liner", tags: ["funny", "bold"] },
  { name: "찐텐션", ko: "진짜 텐션 — 가짜 아닌 흥", en: "for-real energy — no fake hype", tags: ["trendy", "bold"] },
  { name: "똘망이", ko: "똘망똘망 눈 반짝", en: "bright-eyed little one", tags: ["cute", "funny"] },
  { name: "허거덕", ko: "놀랐을 때 나오는 감탄", en: "a startled gasp", tags: ["funny", "cute"] },
  { name: "쌉가능", ko: "완전 가능 — 해낼 수 있어", en: "totally doable", tags: ["trendy", "bold"] },
  { name: "얼탱구리", ko: "얼렁뚱땅 엉뚱함", en: "delightfully absurd", tags: ["funny", "unique"] },
  { name: "갑분싸", ko: "갑자기 분위기 싸해짐", en: "suddenly awkward silence", tags: ["funny", "trendy"] },
  { name: "오반데", ko: "안 되는데? 밈", en: "'that's not right' meme", tags: ["funny", "playful"] },
  { name: "빼박캔트", ko: "빼도 박도 못 함", en: "no doubt about it", tags: ["funny", "trendy"] },
  { name: "만반잘부", ko: "만나서 반가워요 잘 부탁해요", en: "nice to meet you, let's get along", tags: ["warm", "funny"] },
  { name: "머선129", ko: "머선 일이고? 밈", en: "'what's going on' meme", tags: ["funny", "trendy"] },
  { name: "가보자고", ko: "일단 가보자는 추진력", en: "let's just go for it", tags: ["bold", "trendy"] },
  { name: "혼모노", ko: "본모습이 진짜인", en: "a true connoisseur", tags: ["funny", "trendy"] },
  { name: "싹쓰리", ko: "다 쓸어버리는 기세", en: "sweep it all", tags: ["bold", "funny"] },
  { name: "분위기파악", ko: "눈치 빠른 분위기 읽기", en: "reading the room fast", tags: ["funny", "playful"] },
  { name: "텐션업", ko: "텐션 올리는 한 방", en: "turn the energy up", tags: ["trendy", "bold"] },
  { name: "멘탈갑", ko: "멘탈이 강철갑", en: "unshakeable mental armor", tags: ["bold", "funny"] },
  { name: "웃음참기", ko: "웃참하다 터지는", en: "holding back laughter", tags: ["funny", "playful"] },
  { name: "찐막", ko: "진짜 마지막", en: "for real, the last one", tags: ["funny", "trendy"] },
  { name: "오케이큐", ko: "큐 사인 한 방", en: "cue it up", tags: ["playful", "tech"] },
  { name: "뇌절스튜디오", ko: "뇌절도 예술이 되는 스튜디오", en: "a studio where cringe becomes art", tags: ["funny", "trendy"] },
  { name: "존버크루", ko: "존버로 버티는 크루", en: "a crew that endures", tags: ["funny", "bold"] },
  { name: "갓생루틴", ko: "갓생 루틴 공유", en: "best-life routine sharing", tags: ["trendy", "bright"] },
  { name: "도파민러시", ko: "도파민 러시", en: "dopamine rush", tags: ["trendy", "bold"] },
  { name: "킹받잼", ko: "킹받지만 재밌는", en: "riled up but fun", tags: ["funny", "trendy"] }
];
const MEME_EN = [
  { name: "VibeCheck", ko: "분위기 체크 — 텐션 점검", en: "a vibe check — energy inspection", tags: ["trendy", "funny"] },
  { name: "SusBot", ko: "수상한 봇 — 반전 매력", en: "a suspicious bot — twist charm", tags: ["funny", "playful"] },
  { name: "YeetLab", ko: "일단 던지는 실험실", en: "a lab that just yeets it", tags: ["funny", "bold"] },
  { name: "NoCap", ko: "노캡 — 부심 없는 솔직함", en: "no cap — straight talk", tags: ["trendy", "cool"] },
  { name: "RatioTV", ko: "댓글 비율로 이기는 채널", en: "a channel that wins by ratio", tags: ["funny", "bold"] },
  { name: "TouchGrass", ko: "잔디 좀 밟고 오라는 밈", en: "the 'go touch grass' meme", tags: ["funny", "playful"] },
  { name: "MeowCore", ko: "고양이 과몰입 코어", en: "cat-overload core", tags: ["cute", "funny"] },
  { name: "GigaBot", ko: "기가급 봇", en: "a giga-chad bot", tags: ["bold", "tech"] },
  { name: "LarpCore", ko: "진심 몰입 연출 코어", en: "deep-immersion roleplay core", tags: ["funny", "unique"] },
  { name: "OhNoTV", ko: "어우야 채널", en: "the 'oh no' channel", tags: ["funny", "playful"] }
];
const MEME_EXTRA = [
  { name: "똘망봇", ko: "똘망똘망 눈 반짝이는 봇", en: "a bright-eyed bot", tags: ["cute", "funny"] },
  { name: "쌉가능러", ko: "뭐든 완전 가능한 사람", en: "someone who can totally do it", tags: ["trendy", "bold"] },
  { name: "얼탱크루", ko: "얼렁뚱땅 엉뚱한 크루", en: "a delightfully absurd crew", tags: ["funny", "playful"] },
  { name: "오반데TV", ko: "안 되는데?를 외치는 채널", en: "the 'that's not right' channel", tags: ["funny", "trendy"] },
  { name: "빼박장인", ko: "빼도 박도 못 하는 장인", en: "a master with no doubt about it", tags: ["funny", "tech"] },
  { name: "혼모노집사", ko: "진심으로 몰입한 집사", en: "a fully committed butler", tags: ["funny", "cute"] },
  { name: "싹쓰리크루", ko: "다 쓸어버리는 크루", en: "a crew that sweeps it all", tags: ["bold", "funny"] },
  { name: "텐션요정", ko: "텐션을 올려 주는 요정", en: "a fairy that lifts the mood", tags: ["trendy", "cute"] },
  { name: "뇌절금지", ko: "뇌절은 여기까지", en: "no cringe past this point", tags: ["funny", "playful"] },
  { name: "킹받는TV", ko: "킹받게 만드는 채널", en: "a channel that gets you riled up", tags: ["funny", "trendy"] },
  { name: "찐막스튜디오", ko: "진짜 마지막 스튜디오", en: "the for-real final studio", tags: ["funny", "trendy"] },
  { name: "레전드코더", ko: "전설이 된 코더", en: "a legendary coder", tags: ["funny", "tech"] },
  { name: "도파민장인", ko: "도파민을 다루는 장인", en: "a master of dopamine", tags: ["trendy", "bold"] },
  { name: "갓생크루", ko: "갓생으로 똘똘 뭉친 크루", en: "a crew living its best life", tags: ["trendy", "bright"] },
  { name: "존버장인", ko: "존버로 버티는 장인", en: "a master of endurance", tags: ["funny", "bold"] },
  { name: "오케이봇", ko: "오케이 큐 사인 봇", en: "an okay-cue bot", tags: ["playful", "tech"] },
  { name: "꿀잼보장", ko: "꿀잼을 보장하는", en: "fun guaranteed", tags: ["funny", "bold"] },
  { name: "빡겜러", ko: "빡세게 게임하는 사람", en: "a hardcore gamer", tags: ["bold", "playful"] },
  { name: "똘망집사", ko: "똘망똘망 집사", en: "a bright-eyed pet butler", tags: ["cute", "funny"] },
  { name: "허거덕TV", ko: "허거덕 놀라게 하는 채널", en: "a channel full of gasps", tags: ["funny", "playful"] },
  { name: "분위기요정", ko: "분위기를 살리는 요정", en: "a fairy who sets the mood", tags: ["funny", "cute"] },
  { name: "초텐션", ko: "처음부터 끝까지 하이 텐션", en: "high tension from start to finish", tags: ["trendy", "bold"] },
  { name: "존잼TV", ko: "존잼만 모은 채널", en: "a channel of seriously fun stuff", tags: ["funny", "trendy"] },
  { name: "어쩔코더", ko: "어쩔 수 없이 잘하는 코더", en: "a coder who's good whether you like it or not", tags: ["funny", "tech"] }
];
const MEME_ALL = MEME_1020.concat(MEME_EXTRA);

/* ---- pro-tech ---- */
const TECH_A = [
  ["Stack", "기술 스택", "stack"], ["Code", "코드", "code"], ["Dev", "개발", "dev"], ["Data", "데이터", "data"],
  ["Cloud", "클라우드", "cloud"], ["Pixel", "픽셀", "pixel"], ["Byte", "바이트", "byte"], ["Query", "쿼리", "query"],
  ["Vector", "벡터", "vector"], ["Kernel", "커널", "kernel"], ["Ship", "출시", "ship"], ["Next", "다음", "next"],
  ["Swift", "날랜", "swift"], ["Logic", "로직", "logic"], ["Signal", "신호", "signal"], ["Neural", "신경망", "neural"],
  ["Async", "비동기", "async"], ["Prime", "최상위", "prime"], ["Open", "열린", "open"], ["Nimble", "날렵한", "nimble"],
  ["Terra", "대지", "terra"], ["Nova", "새 별", "nova"], ["Core", "핵심", "core"], ["Vault", "금고", "vault"],
  ["Beacon", "등대", "beacon"], ["Orbit", "궤도", "orbit"], ["Pulse", "맥박", "pulse"], ["Patch", "패치", "patch"]
];
const TECH_B = [
  ["Forge", "대장간", "forge"], ["Pilot", "조종사", "pilot"], ["Works", "작업장", "works"], ["Nest", "둥지", "nest"],
  ["Loom", "베틀", "loom"], ["Pulse", "맥박", "pulse"], ["Harbor", "항구", "harbor"], ["Lab", "연구실", "lab"],
  ["Flow", "흐름", "flow"], ["Kit", "키트", "kit"], ["Core", "핵심", "core"], ["Stack", "스택", "stack"],
  ["Hub", "허브", "hub"], ["Ops", "운영", "ops"], ["Studio", "스튜디오", "studio"], ["Dock", "도크", "dock"],
  ["Grid", "격자", "grid"], ["Base", "기반", "base"], ["Cache", "캐시", "cache"], ["Engine", "엔진", "engine"],
  ["Craft", "공방", "craft"], ["Path", "경로", "path"], ["Bay", "작은 만", "bay"], ["Loop", "루프", "loop"]
];
const TECH_KO = [
  { name: "코드포지", ko: "코드를 벼리는 대장간", en: "a forge for code", tags: ["tech", "pro"] },
  { name: "데이터하버", ko: "데이터가 모이는 항구", en: "a harbor where data docks", tags: ["tech", "pro"] },
  { name: "클라우드랩", ko: "구름 위의 연구실", en: "a lab in the cloud", tags: ["tech", "modern"] },
  { name: "스택포지", ko: "스택을 다루는 공방", en: "a workshop for stacks", tags: ["tech", "pro"] },
  { name: "픽셀웍스", ko: "픽셀을 빚는 작업장", en: "a workshop shaping pixels", tags: ["tech", "modern"] },
  { name: "바이트하버", ko: "바이트가 오가는 항구", en: "a harbor of bytes", tags: ["tech", "pro"] },
  { name: "시그널포지", ko: "신호를 벼리는 곳", en: "where signals are forged", tags: ["tech", "bold"] },
  { name: "코드베이스", ko: "코드가 자라는 기반", en: "a base where code grows", tags: ["tech", "pro"] },
  { name: "빌드스택", ko: "빌드를 쌓는 스택", en: "a stack that builds", tags: ["tech", "modern"] },
  { name: "벡터그리드", ko: "벡터가 놓인 격자", en: "a grid of vectors", tags: ["tech", "cool"] }
];

/* ---- compound ---- */
const COMPOUND_A = [
  ["Moon", "달"], ["Star", "별"], ["Mint", "민트"], ["Cloud", "구름"], ["Pixel", "픽셀"], ["Echo", "메아리"],
  ["Neon", "네온"], ["Lucky", "행운"], ["Dream", "꿈"], ["Tiny", "작은"], ["Bright", "환한"], ["Cozy", "아늑한"],
  ["Swift", "날랜"], ["Golden", "황금"], ["Silver", "은빛"], ["Velvet", "벨벳"], ["Sunny", "햇살"], ["Frost", "서리"],
  ["Ember", "불씨"], ["Coral", "산호"], ["Maple", "단풍"], ["Willow", "버드나무"], ["Berry", "베리"], ["Honey", "꿀"]
];
const COMPOUND_B = [
  ["Bloom", "꽃피움"], ["Breeze", "산들바람"], ["Leaf", "잎"], ["Tail", "꼬리"], ["Note", "메모"], ["Craft", "공방"],
  ["Loop", "고리"], ["Nest", "둥지"], ["Wave", "파도"], ["Glow", "빛"], ["Path", "길"], ["Snap", "찰칵"],
  ["Spark", "불꽃"], ["Cove", "작은 만"], ["Peak", "봉우리"], ["Drift", "표류"], ["Fern", "고사리"], ["Pilot", "조종사"],
  ["Diary", "일기"], ["Garden", "정원"], ["Beam", "빛줄기"], ["Yard", "마당"], ["Harbor", "항구"], ["Studio", "스튜디오"]
];
const CATEGORY_SUFFIX = {
  app: ["Tap", "Snap", "Mate", "Nest", "Kit"],
  youtube: ["Log", "Tube", "Diary", "TV", "Cast"],
  game: ["Arena", "Squad", "Raid", "Quest", "Ops"],
  github: ["Kit", "Lab", "Repo", "Stack", "Forge"],
  team: ["Crew", "Squad", "Club", "Guild", "Circle"],
  free: ["Lab", "Studio", "Corner", "Club", "Nest"]
};
const MIXED_SUFFIX = [
  ["Lab", "연구실"], ["Kit", "키트"], ["Studio", "스튜디오"], ["TV", "티비"], ["Bot", "봇"],
  ["Log", "일지"], ["Craft", "공방"], ["Pulse", "맥박"], ["Nest", "둥지"], ["Diary", "일기"],
  ["Club", "클럽"], ["Crew", "크루"]
];

/* ---- fantasy-cyber ---- */
const FANTASY_A = [
  ["Aether", "에테르", "ether"], ["Arcane", "비전", "arcane"], ["Chrono", "시간", "time"], ["Nether", "심연", "nether"],
  ["Hexa", "여섯", "hexa"], ["Neon", "네온", "neon"], ["Void", "공허", "void"], ["Frost", "서리", "frost"],
  ["Glitch", "글리치", "glitch"], ["Lumina", "광휘", "lumina"], ["Synth", "합성", "synth"], ["Zero", "영", "zero"],
  ["Cyber", "사이버", "cyber"], ["Dusk", "황혼", "dusk"], ["Ember", "잔불", "ember"], ["Rune", "룬", "rune"],
  ["Storm", "폭풍", "storm"], ["Dream", "꿈", "dream"], ["Astra", "별", "astra"], ["Obsidian", "흑요", "obsidian"],
  ["Quasar", "퀘이사", "quasar"], ["Phantom", "환영", "phantom"], ["Astral", "성계", "astral"], ["Halo", "후광", "halo"],
  ["Nyx", "밤", "night"], ["Aeon", "영겁", "aeon"]
];
const FANTASY_B = [
  ["nix", "닉스", "nix"], ["veil", "장막", "veil"], ["lex", "어휘", "lex"], ["grid", "격자", "grid"],
  ["lyn", "린", "lyn"], ["wraith", "망령", "wraith"], ["rune", "룬", "rune"], ["spire", "첨탑", "spire"],
  ["byte", "바이트", "byte"], ["aria", "아리아", "aria"], ["vex", "벡스", "vex"], ["reaver", "약탈자", "reaver"],
  ["oracle", "예언자", "oracle"], ["phase", "위상", "phase"], ["core", "코어", "core"], ["shard", "파편", "shard"],
  ["blade", "칼날", "blade"], ["song", "노래", "song"], ["warden", "수호자", "warden"], ["gate", "문", "gate"],
  ["realm", "영역", "realm"], ["echo", "메아리", "echo"], ["flux", "흐름", "flux"]
];

/* ================================================================== builtin generators */

function curatedCand(entry, lang, style) {
  return { name: entry.name, mko: entry.ko, men: entry.en, tags: entry.tags, lang, style };
}

function genShortEn(R) {
  // 18% curated, otherwise composed syllable pair totaling 3–4 letters
  if (R() < 0.22) return curatedCand(pick(R, SHORT_EN_CURATED), "en", "short-en");
  for (let i = 0; i < 12; i++) {
    const a = pick(R, EN_SYL), b = pick(R, EN_SYL);
    if (a[0] === b[0]) continue;
    const raw = a[0] + b[0];
    if (raw.length < 3 || raw.length > 4) continue;
    if (a[0].slice(-1) === b[0][0] || b[0].slice(-1) === a[0][0]) continue;
    const name = cap(raw);
    return {
      name,
      mko: `${a[1]}(${a[0]}) + ${b[1]}(${b[0]}) — ${withJosa(a[1], "과", "와")} ${withJosa(b[1], "을", "를")} 담은 ${raw.length}글자 이름`,
      men: `${a[2]} (${a[0]}) + ${b[2]} (${b[0]}) — a ${raw.length}-letter name carrying ${a[2]} and ${b[2]}`,
      tags: [a[3], b[3], "short"],
      lang: "en",
      style: "short-en"
    };
  }
  return curatedCand(pick(R, SHORT_EN_CURATED), "en", "short-en");
}

function genEmotionalKo(R, params) {
  const length = params.length;
  if (length === "long") {
    const w1 = pick(R, KO_SOFT_WORDS), w2 = pick(R, KO_SOFT_WORDS), suf = pick(R, KO_SOFT_SUFFIX);
    if (w1[0] === w2[0]) return { name: w1[0] + suf[0], mko: `${w1[0]} — ${w1[1]}`, men: `${w1[1]} — a soft Korean name`, tags: ["calm", "emotional"], lang: "ko", style: "emotional-ko" };
    const base = w1[0] + w2[0];
    // pick a short suffix so the total stays 6–9 syllables
    const shortSuf = pick(R, [["결", "texture"], ["빛", " glow"], ["숲", "forest"], ["길", "path"], ["별", "star"], ["봄", "spring"], ["이야기", "story"], ["정원", "garden"]]);
    const name = base + shortSuf[0];
    return {
      name,
      mko: `${w1[0]} + ${w2[0]} + ${shortSuf[0]} — ${withJosa(w1[0], "과", "와")} ${withJosa(w2[0], "이", "가")} 겹쳐진 긴 감성 이름`,
      men: `${w1[1]} + ${w2[1]} + ${shortSuf[1].trim()} — a long, layered Korean name`,
      tags: ["emotional", "dreamy", "calm"],
      lang: "ko",
      style: "emotional-ko"
    };
  }
  if (length === "medium") {
    // curated 4–5 syllable entries first, otherwise join two words (4 syllables) or word+suffix
    const curated = EMOTIONAL_KO.filter((e) => { const n = countScript(e.name).hangul; return n >= 4 && n <= 5; });
    if (R() < 0.55) return curatedCand(pick(R, curated), "ko", "emotional-ko");
    const w = pick(R, KO_SOFT_WORDS), s = pick(R, KO_SOFT_SUFFIX);
    return {
      name: w[0] + s[0],
      mko: `${w[0]} + ${s[0]} — ${w[0]}에 ${s[0]}의 결을 더한 감성 이름`,
      men: `${w[1]} + ${s[1]} — a soft Korean name with a calm echo`,
      tags: ["emotional", "warm"],
      lang: "ko",
      style: "emotional-ko"
    };
  }
  // short: 2–3 syllable curated entries
  const shortCurated = EMOTIONAL_KO.filter((e) => { const n = countScript(e.name).hangul; return n >= 2 && n <= 3; });
  return curatedCand(pick(R, shortCurated), "ko", "emotional-ko");
}

function genMeme(R, params, langWanted) {
  if (langWanted === "en") {
    if (R() < 0.5) return curatedCand(pick(R, MEME_EN), "en", "meme-1020");
    const a = pick(R, ["Vibe", "Sus", "Yeet", "NoCap", "Ratio", "Meow", "Giga", "Larp", "Cringe", "Dank", "Meme", "Flex"]);
    const b = pick(R, ["Bot", "Lab", "TV", "Core", "Check", "Lord", "Gang", "Zone", "Deck", "Club"]);
    return {
      name: a + b,
      mko: `${a} + ${b} — 밈 감성의 영어 이름`,
      men: `${a} + ${b} — a meme-flavoured English name`,
      tags: ["funny", "trendy", "playful"],
      lang: "en",
      style: "meme-1020"
    };
  }
  return curatedCand(pick(R, MEME_ALL), "ko", "meme-1020");
}

function genProTech(R, params, langWanted) {
  if (langWanted === "ko" || (langWanted === "mixed" && R() < 0.35)) {
    if (R() < 0.75) return curatedCand(pick(R, TECH_KO), "ko", "pro-tech");
    const a = pick(R, ["코드", "데이터", "클라우드", "스택", "픽셀", "바이트", "시그널", "벡터"]);
    const b = pick(R, ["포지", "하버", "랩", "웍스", "그리드", "베이스", "독"]);
    return {
      name: a + b,
      mko: `${a} + ${b} — ${a}를 다루는 프로페셔널한 이름`,
      men: `${a} + ${b} — a clean professional name`,
      tags: ["pro", "tech", "modern"],
      lang: "ko",
      style: "pro-tech"
    };
  }
  let a, b;
  for (let i = 0; i < 10; i++) {
    a = pick(R, TECH_A); b = pick(R, TECH_B);
    if (a[0] !== b[0]) break;
  }
  return {
    name: a[0] + b[0],
    mko: `${a[0]}(${a[1]}) + ${b[0]}(${b[1]}) — ${a[1]}와 ${b[1]}를 합친 테크 이름`,
    men: `${a[1]} + ${b[1]} — a crisp tech name pairing ${a[0]} and ${b[0]}`,
    tags: ["pro", "tech", "modern"],
    lang: "en",
    style: "pro-tech"
  };
}

function genCompound(R, params, langWanted) {
  const catSuffix = CATEGORY_SUFFIX[params.category] || CATEGORY_SUFFIX.free;
  if (langWanted === "ko") {
    const w1 = pick(R, KO_SOFT_WORDS), w2 = pick(R, KO_SOFT_WORDS);
    const a = pick(R, ["달빛", "별빛", "구름", "픽셀", "메아리", "네온", "행운", "꿈결", "햇살", "산들"]);
    const b = pick(R, ["포지", "정원", "연구소", "공방", "일기", "산책", "서재", "하버", "스튜디오", "클럽"]);
    if (R() < 0.5) {
      return {
        name: a + b,
        mko: `${a} + ${b} — 두 단어를 겹친 감성 이름`,
        men: `${a} + ${b} — two soft words fused together`,
        tags: ["emotional", "unique"],
        lang: "ko",
        style: "compound"
      };
    }
    return {
      name: w1[0] + w2[0],
      mko: `${w1[0]}(${w1[1]}) + ${w2[0]}(${w2[1]}) — 두 단어 합성 이름`,
      men: `${w1[1]} + ${w2[1]} — a two-word compound`,
      tags: ["emotional", "unique"],
      lang: "ko",
      style: "compound"
    };
  }
  if (langWanted === "mixed") {
    const koreanWord = pick(R, ["달빛", "별빛", "구름", "픽셀", "메아리", "네온", "행운", "꿈결", "햇살", "산들", "초록", "새벽", "바람", "다정", "포근"]);
    const s = pick(R, MIXED_SUFFIX);
    const flip = R() < 0.3;
    const enA = cap(pick(R, COMPOUND_A)[0]);
    const name = flip ? (enA + koreanWord) : (koreanWord + s[0]);
    return {
      name,
      mko: flip
        ? `${enA} + ${koreanWord} — 영어와 한국어를 섞은 이름`
        : `${koreanWord} + ${s[0]}(${s[1]}) — 한국어와 영어를 섞은 이름`,
      men: flip
        ? `English + Korean mix — ${koreanWord} with a global twist`
        : `${s[1]} — a Korean word with one English suffix`,
      tags: ["global", "trendy", "unique"],
      lang: "mixed",
      style: "compound"
    };
  }
  // en
  if (R() < 0.72) {
    let a, b;
    for (let i = 0; i < 10; i++) { a = pick(R, COMPOUND_A); b = pick(R, COMPOUND_B); if (a[0] !== b[0]) break; }
    return {
      name: a[0] + b[0],
      mko: `${a[0]}(${a[1]}) + ${b[0]}(${b[1]}) — ${a[1]}와 ${b[1]}을 겹친 두 단어 이름`,
      men: `${a[1]} + ${b[1]} — a two-word compound name`,
      tags: ["easy", "bright", "unique"],
      lang: "en",
      style: "compound"
    };
  }
  const a2 = pick(R, COMPOUND_A);
  const sfx = pick(R, catSuffix);
  return {
    name: a2[0] + sfx,
    mko: `${a2[0]}(${a2[1]}) + ${sfx} — 대상에 딱 맞춘 두 단어 이름`,
    men: `${a2[1]} + ${sfx} — a two-word name tuned to your category`,
    tags: ["easy", "trendy"],
    lang: "en",
    style: "compound"
  };
}

function genFantasy(R) {
  let a, b;
  for (let i = 0; i < 10; i++) {
    a = pick(R, FANTASY_A); b = pick(R, FANTASY_B);
    if (a[0].toLowerCase() !== b[0].toLowerCase()) break;
  }
  const name = a[0] + b[0];
  return {
    name,
    mko: `${a[0]}(${a[1]}) + ${b[0]}(${b[1]}) — ${a[1]}와 ${b[1]}이 만난 판타지·사이버 이름`,
    men: `${a[2]} + ${b[2]} — a fantasy-cyber name forged from ${a[0]} and ${b[0]}`,
    tags: ["fantasy", "cyber", "unique"],
    lang: "en",
    style: "fantasy-cyber"
  };
}

const STYLE_GEN = {
  "short-en": (R) => genShortEn(R),
  "emotional-ko": (R, p) => genEmotionalKo(R, p),
  "meme-1020": (R, p, l) => genMeme(R, p, l),
  "pro-tech": (R, p, l) => genProTech(R, p, l),
  "compound": (R, p, l) => genCompound(R, p, l),
  "fantasy-cyber": (R) => genFantasy(R)
};

function defaultStylesFor(lang) {
  if (lang === "ko") return ["emotional-ko", "meme-1020", "compound", "pro-tech"];
  if (lang === "en") return ["short-en", "compound", "pro-tech", "fantasy-cyber", "meme-1020"];
  return ["compound", "pro-tech", "emotional-ko", "short-en", "meme-1020", "fantasy-cyber"];
}

/** keyword-derived candidates; returns array of {cand} */
function keywordCandidates(kw, params, R) {
  const list = [];
  const styles = params.styles && params.styles.length ? params.styles : STYLE_KEYS;
  const has = (s) => styles.indexOf(s) !== -1;
  const cat = params.category;
  const isKo = hasHangul(kw);
  if (isKo) {
    const rom = romanizeHangul(kw);
    const capRom = cap(rom);
    const shortRom = capRom.slice(0, 4);
    if (has("short-en") && shortRom.length >= 3) {
      list.push({ name: shortRom, mko: `'${kw}'를 로마자로 줄인 이름 — 키워드를 그대로 품은 짧은 이름`, men: `A short romanized twist on your keyword "${kw}"`, tags: ["short", "cute"], lang: "en", style: "short-en" });
    }
    if (has("compound") || has("pro-tech")) {
      const sfx = pick(R, (CATEGORY_SUFFIX[cat] || ["Lab", "Kit"]).concat(["Lab", "Studio"]));
      list.push({ name: capRom.slice(0, 6) + sfx, mko: `'${kw}'(${rom}) + ${sfx} — 키워드를 앞세운 이름`, men: `"${kw}" (${rom}) + ${sfx} — your keyword up front`, tags: ["global", "modern"], lang: "en", style: has("compound") ? "compound" : "pro-tech" });
    }
    if (has("fantasy-cyber")) {
      list.push({ name: capRom.slice(0, 6) + pick(R, ["veil", "nix", "aria", "spire", "phase", "rune"]), mko: `'${kw}'에서 따온 판타지풍 이름`, men: `A fantasy twist on your keyword "${kw}"`, tags: ["fantasy", "unique"], lang: "en", style: "fantasy-cyber" });
    }
    if (has("emotional-ko")) {
      list.push({ name: kw + pick(R, ["결", "담", "숲", "빛", "봄", "정원"]), mko: `'${kw}'에 결을 더한 감성 이름`, men: `"${kw}" with a soft Korean touch`, tags: ["emotional", "warm"], lang: "ko", style: "emotional-ko" });
    }
    if (has("meme-1020")) {
      list.push({ name: kw + pick(R, ["집사", "요정", "금지", "크루", "봇"]), mko: `'${kw}' + 밈 감성 — 웃음 포인트`, men: `"${kw}" with a meme twist`, tags: ["funny", "playful"], lang: "ko", style: "meme-1020" });
    }
    if (has("pro-tech") || has("compound")) {
      list.push({ name: kw + pick(R, ["랩", "포지", "스튜디오"]), mko: `'${kw}' + 테크 감성`, men: `"${kw}" in a pro-tech style`, tags: ["pro", "modern"], lang: "ko", style: has("pro-tech") ? "pro-tech" : "compound" });
      list.push({ name: kw + pick(R, ["Lab", "Kit", "Studio", "TV"]), mko: `'${kw}' + 영어 한 단어 — 한영 혼합 이름`, men: `"${kw}" plus one English word — a mixed-script name`, tags: ["global", "trendy"], lang: "mixed", style: has("pro-tech") ? "pro-tech" : "compound" });
    }
  } else {
    const capKw = cap(kw.toLowerCase());
    const root = capKw.slice(0, 6);
    if (has("short-en")) {
      const shortBase = capKw.length <= 4 ? capKw : capKw.slice(0, 4);
      list.push({ name: shortBase, mko: `키워드 '${kw}'를 그대로 살린 짧은 이름`, men: `A short name that keeps your keyword "${kw}"`, tags: ["short", "easy"], lang: "en", style: "short-en" });
    }
    if (has("compound") || has("pro-tech")) {
      const sfx = pick(R, (CATEGORY_SUFFIX[cat] || ["Lab", "Kit"]).concat(["Lab", "Studio", "Kit", "Forge"]));
      list.push({ name: root + sfx, mko: `'${kw}' + ${sfx} — 키워드를 앞세운 두 단어 이름`, men: `"${kw}" + ${sfx} — your keyword up front`, tags: ["global", "modern"], lang: "en", style: has("compound") ? "compound" : "pro-tech" });
    }
    if (has("fantasy-cyber")) {
      list.push({ name: root + pick(R, ["veil", "nix", "aria", "spire", "phase", "rune"]), mko: `'${kw}'에서 따온 판타지풍 이름`, men: `A fantasy twist on your keyword "${kw}"`, tags: ["fantasy", "unique"], lang: "en", style: "fantasy-cyber" });
    }
    if (has("meme-1020")) {
      list.push({ name: capKw + pick(R, ["Bot", "Core", "TV", "Club"]), mko: `'${kw}' + 밈 감성`, men: `"${kw}" with a meme twist`, tags: ["funny", "playful"], lang: "en", style: "meme-1020" });
      list.push({ name: capKw + pick(R, ["집사", "요정", "금지"]), mko: `'${kw}' + 한국어 밈 감성 — 한영 혼합`, men: `"${kw}" plus a Korean meme suffix — mixed script`, tags: ["funny", "global"], lang: "mixed", style: "meme-1020" });
    }
    if (has("emotional-ko") || has("compound")) {
      list.push({ name: capKw + pick(R, ["숲", "결", "빛"]), mko: `'${kw}' + 한국어 감성 — 한영 혼합 이름`, men: `"${kw}" plus a soft Korean word — mixed script`, tags: ["emotional", "global"], lang: "mixed", style: has("emotional-ko") ? "emotional-ko" : "compound" });
    }
  }
  return list;
}

/* words never allowed in a generated name (profanity, slurs, hate) */
const BAD_WORDS = ["병신", "븅", "시발", "씨발", "씨빨", "ㅅㅂ", "좆", "지랄", "엠창", "새끼", "개같", "걸레", "창녀", "빡대가리", "애미", "애비", "니미", "패드립", "한남", "한녀", "김치녀", "메갈", "일베", "나치", "히틀러", "섹스", "야동", "porn", "nigger", "faggot", "rape", "slut"];
function isCleanName(name) {
  const s = String(name || "").toLowerCase().replace(/\s+/g, "");
  for (const w of BAD_WORDS) { if (s.indexOf(w) !== -1) return false; }
  return true;
}

function generateBuiltin(params, seed) {
  const R = mulberry32(seed);
  const want = Math.max(8, Math.min(10, Number(params.count) || 10));
  const styles = params.styles && params.styles.length ? params.styles : defaultStylesFor(params.lang);
  const exclude = (params.exclude || []).map((s) => s.toLowerCase()).filter(Boolean);
  const out = [];
  const seen = new Set();

  const isMixedName = (name) => hasHangul(name) && hasLatin(name);
  const mixedTarget = params.lang === "mixed" ? Math.ceil(want * 0.6) : 0;
  function mixedShort() { return out.filter((c) => isMixedName(c.name)).length < mixedTarget; }
  function acceptable(c, enforceLength, requireMixed) {
    if (!c || !c.name) return false;
    const name = String(c.name).trim();
    if (name.length < 2 || name.length > 32) return false;
    if (!isCleanName(name)) return false;
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    for (const ex of exclude) { if (key.indexOf(ex) !== -1) return false; }
    if (!passesLang(name, params.lang)) return false;
    if (requireMixed && !isMixedName(name)) return false;
    if (enforceLength && !passesLength(name, params.length)) return false;
    return true;
  }
  function add(c) {
    seen.add(c.name.toLowerCase());
    out.push(c);
    return out.length >= want;
  }

  // 1) keyword candidates (up to 4)
  const kws = params.keywords || [];
  if (kws.length) {
    let kwPool = [];
    for (const kw of kws.slice(0, 3)) kwPool = kwPool.concat(shuffle(R, keywordCandidates(kw, params, R)));
    let added = 0;
    for (const c of kwPool) {
      if (added >= 4) break;
      if (acceptable(c, true)) { add(c); added++; }
    }
    // relaxed length for keyword names if none passed
    if (added === 0) {
      for (const c of kwPool) {
        if (added >= 3) break;
        if (acceptable(c, false)) { add(c); added++; }
      }
    }
  }

  // 2) round-robin style generation with length constraint
  //    (mixed mode first fills with real mixed-script names)
  const order = shuffle(R, styles);
  let guard = 0;
  while (out.length < want && guard < 2600) {
    guard++;
    const st = order[guard % order.length];
    const gen = STYLE_GEN[st];
    if (!gen) continue;
    const c = gen(R, params, params.lang);
    if (acceptable(c, true, mixedShort())) add(c);
  }

  // 3) relax length (still obey lang / exclude / dedupe)
  guard = 0;
  while (out.length < want && guard < 1400) {
    guard++;
    const st = order[guard % order.length];
    const gen = STYLE_GEN[st];
    if (!gen) continue;
    const c = gen(R, params, params.lang);
    if (mixedShort()) {
      // still short on mixed-script names: route through the mixed generator
      const mc = (st === "compound" || st === "pro-tech" || st === "emotional-ko" || st === "meme-1020") ? genCompound(R, params, "mixed") : null;
      if (mc && acceptable(mc, false, true)) add(mc);
    }
    if (acceptable(c, false, false)) add(c);
  }

  // 4) fallback to default styles for the language (in case chosen styles conflicted with lang)
  if (out.length < want) {
    const fallbackStyles = shuffle(R, defaultStylesFor(params.lang));
    guard = 0;
    while (out.length < want && guard < 1600) {
      guard++;
      const st = fallbackStyles[guard % fallbackStyles.length];
      const c = STYLE_GEN[st](R, params, params.lang);
      if (acceptable(c, false)) add(c);
    }
  }

  // 5) absolute last resort: exhaustive scan of curated pools with dedupe only
  if (out.length < want) {
    const pools = []
      .concat(SHORT_EN_CURATED.map((e) => curatedCand(e, "en", "short-en")))
      .concat(EMOTIONAL_KO.map((e) => curatedCand(e, "ko", "emotional-ko")))
      .concat(MEME_1020.map((e) => curatedCand(e, "ko", "meme-1020")))
      .concat(MEME_EN.map((e) => curatedCand(e, "en", "meme-1020")))
      .concat(TECH_KO.map((e) => curatedCand(e, "ko", "pro-tech")));
    for (const c of shuffle(R, pools)) {
      if (out.length >= want) break;
      if (!seen.has(c.name.toLowerCase()) && !exclude.some((e) => c.name.toLowerCase().indexOf(e) !== -1)) add(c);
    }
  }

  return out.slice(0, want);
}

function localize(list, ui) {
  const key = ui === "en" ? "en" : "ko";
  return list.map((c) => {
    const tags = (c.tags || []).map((tk) => (TAGS[tk] ? TAGS[tk][key] : tk)).filter(Boolean).slice(0, 3);
    return {
      name: c.name,
      meaning: String((ui === "en" ? (c.men || c.mko) : (c.mko || c.men)) || "").slice(0, 140),
      tags: tags.length ? tags : [TAGS.unique[key]]
    };
  });
}

/* ================================================================== free AI providers */

const AI_PROVIDERS = [
  { id: "workers-ai", kind: "workers-ai", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", timeoutMs: 11000, maxTokens: 1500 },
  { id: "kilo", endpoint: "https://ai-gateway.kilo.ai/api/v1/chat/completions", model: "upstage/solar-mini-4-5-free", timeoutMs: 11000, maxTokens: 1500 },
  { id: "pollinations", endpoint: "https://text.pollinations.ai/openai/chat/completions", model: "openai-fast", timeoutMs: 8000, maxTokens: 1500 },
  { id: "ovh", endpoint: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", model: "gpt-oss-120b", timeoutMs: 11000, maxTokens: 1500 }
];

function buildNamePrompt(p, ui) {
  const en = ui === "en";
  const cat = CATEGORIES[p.category][en ? "en" : "ko"];
  const styles = (p.styles.length ? p.styles : STYLE_KEYS).map((s) => STYLE_LABELS[s][en ? "en" : "ko"]).join(", ");
  const len = LENGTH_DESC[p.length][en ? "en" : "ko"];
  const lang = LANG_DESC[p.lang][en ? "en" : "ko"];
  const kw = p.keywords.join(", ");
  const ex = p.exclude.join(", ");
  const system = en
    ? "You are the lead naming director of NameCraft, a naming studio for apps, channels, games, GitHub projects, teams and characters. Reply with exactly ONE valid JSON object and nothing else — no markdown fences, no commentary, no greeting. Schema: {\"names\":[{\"name\":\"...\",\"meaning\":\"one-line meaning or hook\",\"tags\":[\"pronunciation/feel tag\",\"second tag\"]}]}. Every name must be unique, easy to pronounce, and strictly follow the requested category, styles, character length and language. Keywords/mood are hints: use them only when a name still sounds natural — never chop them into awkward fragments for every name. Excluded words must never appear. Never use profanity, slurs, sexual or hateful language — meme names stay wholesome."
    : "너는 네이밍 스튜디오 'NameCraft'의 수석 네이밍 디렉터다. 앱·채널·게임·GitHub 프로젝트·팀·캐릭터 이름을 짓는다. 반드시 유효한 JSON 객체 하나만 출력한다. 마크다운 코드블록·설명·인사말·영어로 된 군말 금지. 형식: {\"names\":[{\"name\":\"이름\",\"meaning\":\"한 줄 의미 또는 포인트\",\"tags\":[\"발음·느낌 태그\"]}]}. 모든 이름은 중복 없이 부르기 쉬워야 하고, 요청한 대상·스타일·글자수·언어를 반드시 따른다. 한국어 이름은 실제로 부르기 자연스러운 단어나 조합으로 짓는다. 키워드/분위기는 참고용이며, 자연스럽지 않으면 이름에 억지로 끼워 넣지 마라(예: '뇌절'을 '뇌구'처럼 잘라 쓰지 말 것). 제외 단어는 절대 쓰지 않는다. 욕설·비하·성적 표현·혐오 표현은 절대 쓰지 마라(밈·병맛도 건전하게). meaning과 tags는 반드시 한국어로 쓴다.";
  const lines = en
    ? [
        `Target: ${cat}`,
        `Styles: ${styles}`,
        `Length: ${len}`,
        `Language: ${lang}`,
        `Keywords / mood: ${kw || "(none — invent freely from the target and styles)"}`,
        `Excluded words (never use): ${ex || "(none)"}`,
        `Count: 10`,
        `Rules: name obeys the length and language exactly; meaning is one line, max 60 characters; tags 1-3 short feel/pronunciation words; no duplicates; no numbering.`
      ]
    : [
        `대상: ${cat}`,
        `스타일: ${styles}`,
        `글자수: ${len}`,
        `언어: ${lang}`,
        `키워드/분위기: ${kw || "(없음 — 대상과 스타일에서 자유롭게)"}`,
        `제외할 단어(절대 포함 금지): ${ex || "(없음)"}`,
        `개수: 10개`,
        `규칙: name은 글자수·언어를 정확히 지킨다. meaning은 한 줄 60자 이내로 '왜 이 이름인지/어떤 느낌인지'를 쓴다. tags는 1~3개의 짧은 발음·느낌 태그. 중복 금지, 번호 붙이지 말 것.`
      ];
  return { system, user: lines.join("\n") };
}

function extractAIText(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  let t = "";
  if (Array.isArray(data.choices) && data.choices[0]) {
    const m = data.choices[0].message || {};
    t = typeof m.content === "string" ? m.content : (Array.isArray(m.content) ? m.content.map((c) => (c && c.text) || "").join("") : "");
  }
  if (!t && typeof data.response === "string") t = data.response;
  return String(t || "");
}

async function callWorkersAI(p, system, user, env) {
  const messages = [{ role: "system", content: system }, { role: "user", content: user }];
  // 1) AI binding (if bound on the Pages project)
  if (env && env.AI && typeof env.AI.run === "function") {
    const out = await env.AI.run(p.model, { messages, max_tokens: p.maxTokens });
    const text = extractAIText(out);
    if (text.trim()) return { text: text.trim(), model: p.model };
    throw new Error("empty_content");
  }
  // 2) REST API with the Workers AI token
  const token = env && env.CLOUDFLARE_WORKERS_AI_TOKEN;
  if (!token) throw new Error("no_token");
  const account = (env && env.CLOUDFLARE_ACCOUNT_ID) || DEFAULT_ACCOUNT_ID;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p.timeoutMs);
  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${p.model}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ messages, max_tokens: p.maxTokens }),
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error("http_" + res.status);
    const data = await res.json();
    if (data && data.success === false) throw new Error("cf_error");
    const result = data && data.result !== undefined ? data.result : data;
    const text = extractAIText(result);
    if (!text.trim()) throw new Error("empty_content");
    return { text: text.trim(), model: p.model };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAICompatible(p, system, user) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p.timeoutMs);
  try {
    const res = await fetch(p.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "NameCraft/1.0 (+https://yjun-namecraft.pages.dev)"
      },
      body: JSON.stringify({
        model: p.model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        max_tokens: p.maxTokens,
        stream: false
      }),
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error("http_" + res.status);
    const data = await res.json();
    const text = extractAIText(data);
    if (!text.trim()) throw new Error("empty_content");
    return { text: text.trim(), model: (data && data.model) || p.model };
  } finally {
    clearTimeout(timer);
  }
}

function parseAINames(text) {
  let s = String(text || "").trim();
  s = s.replace(/^```[a-zA-Z0-9_-]*\s*/, "").replace(/```\s*$/, "").trim();
  const tryParse = (str) => { try { return JSON.parse(str); } catch (_) { return null; } };
  let obj = tryParse(s);
  if (!obj) {
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a >= 0 && b > a) obj = tryParse(s.slice(a, b + 1));
  }
  if (!obj) {
    const a = s.indexOf("["), b = s.lastIndexOf("]");
    if (a >= 0 && b > a) obj = tryParse(s.slice(a, b + 1));
  }
  let arr = Array.isArray(obj) ? obj : (obj && (obj.names || obj.results || obj.items));
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const it of arr) {
    if (!it) continue;
    if (typeof it === "string") { if (it.trim()) out.push({ name: it.trim(), meaning: "", tags: [] }); continue; }
    const nm = String(it.name || it.title || "").replace(/^[\d.\-)\s]+/, "").replace(/[*_`"]/g, "").trim();
    if (!nm) continue;
    let tags = it.tags;
    if (typeof tags === "string") tags = tags.split(/[,·/|]/);
    if (!Array.isArray(tags)) tags = [];
    out.push({
      name: nm,
      meaning: String(it.meaning || it.desc || it.description || it.note || "").replace(/\s+/g, " ").trim(),
      tags: tags.map((t) => String(t).replace(/[#*_`"]/g, "").trim()).filter(Boolean).slice(0, 3)
    });
  }
  return out;
}

function validateAINames(raw, params, ui) {
  const out = [];
  const seen = new Set();
  const ex = (params.exclude || []).map((s) => s.toLowerCase());
  const fallbackMeaning = ui === "en" ? "An AI-picked name — see how it sounds out loud." : "AI가 고른 이름 — 소리 내어 불러 보세요.";
  for (const it of raw) {
    const name = String(it.name || "").replace(/\s+/g, " ").trim().slice(0, 32);
    if (name.length < 2) continue;
    if (!isCleanName(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    if (ex.some((e) => key.indexOf(e) !== -1)) continue;
    if (!passesLang(name, params.lang)) continue;
    seen.add(key);
    let tags = (it.tags || []).map((t) => String(t).slice(0, 18)).filter(Boolean).slice(0, 3);
    if (!tags.length) tags = [ui === "en" ? "AI pick" : "AI 추천"];
    const meaning = it.meaning ? it.meaning : (ui === "en" ? `A name with a ${tags.join(", ")} feel — try it out loud.` : `${tags.join("·")} 느낌의 이름 — 소리 내어 불러 보세요.`);
    out.push({ name, meaning: meaning.slice(0, 120), tags });
    if (out.length >= 10) break;
  }
  return out;
}

/* ================================================================== auth + guest trial
 * POST /api/auth/signup {email, password} → user:<email> (PBKDF2-SHA256, never plaintext) + HMAC-SHA256 session token
 * POST /api/auth/login  {email, password} → session token
 * POST /api/auth/logout (Bearer)          → bumps pv (invalidates old tokens)
 * GET  /api/auth/me     (Bearer)          → {ok, email}
 * GET  /api/trial                         → guest trial counts (per IP hash, per KST day)
 * Guests: generate 2 times; logged-in users are unlimited.
 */
const AUTH_ITER = 100000;
const SESSION_TTL_SEC = 60 * 60 * 24 * 30; /* 30 days */
const AUTH_RATE_LIMIT = 40;
const authRateMap = new Map();
const TRIAL_LIMITS = { generate: 2 };
const TRIAL_TTL_SEC = 60 * 60 * 48;
const trialMem = new Map();
const textEnc = new TextEncoder();
const textDec = new TextDecoder();

function bytesToHex(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
  return s;
}
function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
function b64urlEncode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function b64urlEncodeText(str) { return b64urlEncode(textEnc.encode(str)); }
function b64urlDecodeText(str) {
  let s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  s += "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return textDec.decode(bytes);
}
function constantTimeEqual(a, b) {
  const x = String(a || ""), y = String(b || "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
async function pbkdf2Hex(password, saltHex, iterations) {
  const keyMaterial = await crypto.subtle.importKey("raw", textEnc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: hexToBytes(saltHex), iterations: iterations || AUTH_ITER, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}
async function hmacSign(data, secret) {
  const key = await crypto.subtle.importKey("raw", textEnc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, textEnc.encode(data));
  return b64urlEncode(new Uint8Array(sig));
}
async function issueSessionToken(env, email, pv) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncodeText(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64urlEncodeText(JSON.stringify({ sub: email, iat: now, exp: now + SESSION_TTL_SEC, pv: pv || 1 }));
  const body = header + "." + payload;
  const sig = await hmacSign(body, env.AUTH_SECRET);
  return {
    token: body + "." + sig,
    expiresAt: new Date((now + SESSION_TTL_SEC) * 1000).toISOString()
  };
}
async function verifySessionToken(env, token) {
  if (!token || !env.AUTH_SECRET || !env.NAMECRAFT_KV) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const expected = await hmacSign(parts[0] + "." + parts[1], env.AUTH_SECRET);
  if (!constantTimeEqual(parts[2], expected)) return null;
  let payload = null;
  try { payload = JSON.parse(b64urlDecodeText(parts[1])); } catch (_) { return null; }
  if (!payload || !payload.sub) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < now) return null;
  let user = null;
  try { user = await env.NAMECRAFT_KV.get("user:" + payload.sub, "json"); } catch (_) { return null; }
  if (!user || !user.email) return null;
  if ((user.pv || 1) !== (payload.pv || 1)) return null;
  return { email: user.email, user: user, payload: payload };
}
function bearerToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (!/^Bearer\s+/i.test(auth)) return "";
  return auth.replace(/^Bearer\s+/i, "").trim();
}
async function authFromRequest(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  try { return await verifySessionToken(env, token); } catch (_) { return null; }
}
function publicUser(user) {
  return { email: user.email, createdAt: user.createdAt || null };
}

/* Guest trial: soft count per IP hash per KST day in KV. A key is written only after a successful
 * guest response (at most 2+1 per IP/day), so KV daily writes stay small; isolate memory backs it up. */
function kstDay() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
async function clientIpHash(env, ip) {
  const buf = await crypto.subtle.digest("SHA-256", textEnc.encode("trial|" + (env.AUTH_SECRET || "namecraft") + "|" + ip));
  return bytesToHex(new Uint8Array(buf)).slice(0, 24);
}
function publicTrial(t) { return { limit: t.limit, used: t.used, remaining: t.remaining }; }
async function trialCheck(env, ip, kind) {
  const limit = TRIAL_LIMITS[kind] || 0;
  const day = kstDay();
  const h = await clientIpHash(env, ip || "anon");
  const key = "trial:" + kind + ":" + day + ":" + h;
  const memKey = kind + ":" + day + ":" + h;
  let used = 0;
  let kvRead = false;
  if (env.NAMECRAFT_KV) {
    try { const rec = await env.NAMECRAFT_KV.get(key, "json"); kvRead = true; if (rec && Number(rec.count) > 0) used = Number(rec.count); } catch (_) {}
  }
  /* KV is the source of truth; isolate memory only backs it up when KV is unavailable. */
  if (!kvRead) { const m = trialMem.get(memKey); if (m && m.count > used) used = m.count; }
  used = Math.min(limit, used);
  return { limit: limit, used: used, remaining: Math.max(0, limit - used), _key: key, _memKey: memKey };
}
async function trialCommit(env, state) {
  const now = Date.now();
  const nextUsed = Math.min(state.limit, state.used + 1);
  trialMem.set(state._memKey, { count: nextUsed, ts: now });
  if (trialMem.size > 400) {
    for (const [k, v] of trialMem) { if (now - v.ts > TRIAL_TTL_SEC * 1000) trialMem.delete(k); }
  }
  if (env.NAMECRAFT_KV) {
    try {
      await env.NAMECRAFT_KV.put(state._key, JSON.stringify({ count: nextUsed, updatedAt: new Date(now).toISOString() }), { expirationTtl: TRIAL_TTL_SEC });
    } catch (_) {}
  }
  return { limit: state.limit, used: nextUsed, remaining: Math.max(0, state.limit - nextUsed) };
}

async function handleSignup(request, env, origin) {
  const parsed = await readJsonBody(request, 8192);
  if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, origin);
  const email = normalizeEmail(parsed.body.email);
  const password = String(parsed.body.password == null ? "" : parsed.body.password);
  if (!validEmail(email)) return json({ ok: false, error: "invalid_email" }, 400, origin);
  if (password.length < 6) return json({ ok: false, error: "password_too_short" }, 400, origin);
  if (password.length > 200) return json({ ok: false, error: "password_too_long" }, 400, origin);
  const key = "user:" + email;
  let existing = null;
  try { existing = await env.NAMECRAFT_KV.get(key, "json"); } catch (_) {}
  if (existing) return json({ ok: false, error: "email_taken" }, 409, origin);
  const salt = randomHex(16);
  const hash = await pbkdf2Hex(password, salt, AUTH_ITER);
  const now = new Date().toISOString();
  const record = { email: email, provider: "password", salt: salt, hash: hash, iter: AUTH_ITER, pv: 1, createdAt: now, updatedAt: now };
  await env.NAMECRAFT_KV.put(key, JSON.stringify(record));
  const session = await issueSessionToken(env, email, record.pv);
  return json({ ok: true, email: email, token: session.token, expiresAt: session.expiresAt, user: publicUser(record) }, 200, origin);
}
async function handleLogin(request, env, origin) {
  const parsed = await readJsonBody(request, 8192);
  if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, origin);
  const email = normalizeEmail(parsed.body.email);
  const password = String(parsed.body.password == null ? "" : parsed.body.password);
  if (!validEmail(email) || !password) return json({ ok: false, error: "invalid_credentials" }, 401, origin);
  let user = null;
  try { user = await env.NAMECRAFT_KV.get("user:" + email, "json"); } catch (_) {}
  if (!user || !user.hash || !user.salt) return json({ ok: false, error: "invalid_credentials" }, 401, origin);
  const hash = await pbkdf2Hex(password, user.salt, user.iter || AUTH_ITER);
  if (!constantTimeEqual(hash, user.hash)) return json({ ok: false, error: "invalid_credentials" }, 401, origin);
  const session = await issueSessionToken(env, email, user.pv || 1);
  return json({ ok: true, email: email, token: session.token, expiresAt: session.expiresAt, user: publicUser(user) }, 200, origin);
}
async function handleLogout(request, env, origin) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  const v = await authFromRequest(request, env);
  if (v) {
    const user = v.user;
    user.pv = (user.pv || 1) + 1;
    user.updatedAt = new Date().toISOString();
    try { await env.NAMECRAFT_KV.put("user:" + user.email, JSON.stringify(user)); } catch (_) {}
  }
  return json({ ok: true }, 200, origin);
}
function authPreflight(origin) {
  const h = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  });
  if (origin) h.set("Access-Control-Allow-Origin", origin);
  return new Response(null, { status: 204, headers: h });
}
async function handleAuthRoute(request, url, env, origin) {
  const path = url.pathname;
  if (request.method === "OPTIONS") return authPreflight(origin);
  if (path === "/api/trial") {
    if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
    const v = await authFromRequest(request, env);
    if (v) return json({ ok: true, guest: false, unlimited: true, email: v.user.email }, 200, origin);
    const vip = await adminSuite.resolveVip(request, env);
    if (vip.active) return json({ ok: true, guest: false, unlimited: true, vip: true }, 200, origin);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    const trial = {};
    for (const kind of Object.keys(TRIAL_LIMITS)) trial[kind] = publicTrial(await trialCheck(env, ip, kind));
    return json({ ok: true, guest: true, trial: trial }, 200, origin);
  }
  if (path === "/api/auth/me") {
    if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
    const v = await authFromRequest(request, env);
    if (!v) return json({ ok: false, error: "unauthorized" }, 401, origin);
    return json({ ok: true, email: v.user.email, user: publicUser(v.user) }, 200, origin);
  }
  if (path === "/api/auth/signup" || path === "/api/auth/login") {
    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
    if (!env.NAMECRAFT_KV) return json({ ok: false, error: "kv_not_bound" }, 500, origin);
    if (!env.AUTH_SECRET) return json({ ok: false, error: "auth_not_configured" }, 503, origin);
    const ip = request.headers.get("CF-Connecting-IP") || "anon";
    if (!checkRate(ip, authRateMap, AUTH_RATE_LIMIT)) return json({ ok: false, error: "rate_limited" }, 429, origin);
    return path === "/api/auth/signup" ? handleSignup(request, env, origin) : handleLogin(request, env, origin);
  }
  if (path === "/api/auth/logout") {
    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
    return handleLogout(request, env, origin);
  }
  return json({ ok: false, error: "not_found" }, 404, origin);
}

async function handleGenerate(request, env, origin) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  const ip = request.headers.get("CF-Connecting-IP") || "anon";
  if (!checkRate(ip, rateMap, RATE_LIMIT)) return json({ ok: false, error: "rate_limited" }, 429, origin);
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > 20000) return json({ ok: false, error: "payload_too_large" }, 413, origin);
  let body = null;
  try { body = await request.json(); } catch (_) { return json({ ok: false, error: "invalid_json" }, 400, origin); }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid_json" }, 400, origin);

  const category = CATEGORIES[body.category] ? body.category : "free";
  const styles = Array.isArray(body.styles) ? body.styles.filter((s) => STYLE_KEYS.indexOf(s) !== -1).slice(0, 6) : [];
  const length = (body.length === "short" || body.length === "long") ? body.length : "medium";
  const lang = (body.lang === "en" || body.lang === "ko" || body.lang === "mixed") ? body.lang : "mixed";
  const ui = body.ui === "en" ? "en" : "ko";
  const keywordsRaw = cleanText(body.keywords, 120);
  const excludeRaw = cleanText(body.exclude, 120);
  const splitTokens = (s) => s.split(/[,\n\/]+|\s{2,}/).map((x) => x.trim()).filter(Boolean).slice(0, 6);
  let keywords = splitTokens(keywordsRaw);
  if (keywords.length === 1 && keywords[0].indexOf(" ") !== -1) keywords = keywords[0].split(/\s+/).filter(Boolean).slice(0, 4);
  const exclude = splitTokens(excludeRaw).map((x) => x.toLowerCase()).filter((x) => x.length >= 1 && x.length <= 20).slice(0, 12);
  const count = Math.max(8, Math.min(10, Number(body.count) || 10));

  const user = await authFromRequest(request, env);
  let trialState = null;
  if (!user) {
    const vip = await adminSuite.resolveVip(request, env);
    if (vip.active) trialState = null;
    else trialState = await trialCheck(env, ip, "generate");
    if (trialState && trialState.remaining <= 0) {
      return json({
        ok: false, error: "login_required",
        message: ui === "en" ? "You've used all free trial runs. Sign in to keep generating without limits." : "무료 체험을 모두 사용했어요. 로그인하면 무제한으로 계속 뽑을 수 있어요.",
        trial: publicTrial(trialState)
      }, 403, origin);
    }
  }

  const params = { category, styles, length, lang, keywords, exclude, count, ui };
  const started = Date.now();
  const seed = hashStr(JSON.stringify([category, styles, length, lang, keywords, exclude, Date.now(), Math.random()]));

  // builtin pool is always prepared — also used to top up partial AI results
  let aiNames = [];
  let provider = "builtin";
  let model = "namecraft-builtin-v1";
  const attempts = [];
  let aiRawText = "";

  try {
    const { system, user } = buildNamePrompt(params, ui);
    for (const p of AI_PROVIDERS) {
      if (Date.now() - started > TOTAL_BUDGET_MS) { attempts.push({ provider: p.id, error: "skipped_budget" }); continue; }
      if (p.kind === "workers-ai" && !(env && (env.AI || env.CLOUDFLARE_WORKERS_AI_TOKEN))) { attempts.push({ provider: p.id, error: "no_token" }); continue; }
      try {
        const out = p.kind === "workers-ai"
          ? await callWorkersAI(p, system, user, env)
          : await callOpenAICompatible(p, system, user);
        const parsed = parseAINames(out.text);
        const valid = validateAINames(parsed, params, ui);
        if (valid.length >= 8) {
          aiNames = valid.slice(0, count);
          provider = p.id;
          model = out.model;
          aiRawText = out.text.slice(0, 200);
          break;
        }
        attempts.push({ provider: p.id, error: "only_" + valid.length + "_valid" });
        if (valid.length > aiNames.length) { aiNames = valid; provider = p.id; model = out.model; }
      } catch (e) {
        attempts.push({ provider: p.id, error: String((e && e.message) || e).slice(0, 60) });
      }
    }
  } catch (e) {
    attempts.push({ provider: "prompt", error: String((e && e.message) || e).slice(0, 60) });
  }

  let names = [];
  let engine = "builtin";
  if (aiNames.length >= 8) {
    names = aiNames.slice(0, count);
    engine = "ai";
  } else {
    const builtin = localize(generateBuiltin(params, seed), ui);
    if (aiNames.length > 0) {
      const seen = new Set(aiNames.map((n) => n.name.toLowerCase()));
      const merged = aiNames.slice();
      for (const b of builtin) {
        if (merged.length >= count) break;
        if (!seen.has(b.name.toLowerCase())) { seen.add(b.name.toLowerCase()); merged.push(b); }
      }
      names = merged;
      engine = "ai+builtin";
    } else {
      names = builtin;
      engine = "builtin";
      provider = "builtin";
      model = "namecraft-builtin-v1";
    }
  }

  // final safety: never return fewer than 8
  if (names.length < 8) {
    const extra = localize(generateBuiltin(Object.assign({}, params, { count: 10 }), seed ^ 0x9e3779b9), ui);
    const seen = new Set(names.map((n) => n.name.toLowerCase()));
    for (const e of extra) {
      if (names.length >= count) break;
      if (!seen.has(e.name.toLowerCase())) { seen.add(e.name.toLowerCase()); names.push(e); }
    }
    if (engine === "ai") engine = "ai+builtin";
  }

  const trialOut = trialState ? await trialCommit(env, trialState) : null;
  return json({
    ok: true,
    names: names.slice(0, count),
    count: names.length,
    engine,
    provider,
    model,
    ms: Date.now() - started,
    trial: trialOut || undefined,
    attempts: attempts.length ? attempts : undefined,
    echo: { category, styles, length, lang, keywords, exclude }
  }, 200, origin);
}

/* ================================================================== email capture + sponsor inquiry */

function normalizeEmail(s) { return String(s == null ? "" : s).trim().toLowerCase(); }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function validEmail(e) { return typeof e === "string" && e.length >= 5 && e.length <= 254 && EMAIL_RE.test(e); }
function randomHex(nBytes) {
  const b = new Uint8Array(nBytes);
  crypto.getRandomValues(b);
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}
async function readJsonBody(request, maxBytes) {
  const raw = await request.text();
  if (raw.length > (maxBytes || 8192)) return { error: "payload_too_large" };
  try {
    const body = JSON.parse(raw || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_json" };
    return { body };
  } catch (_) { return { error: "invalid_json" }; }
}
async function subscriberCount(env) {
  let total = 0, cursor;
  for (let i = 0; i < 10; i++) {
    const res = await env.NAMECRAFT_KV.list({ prefix: "sub:", cursor });
    total += (res.keys || []).length;
    if (res.list_complete || !res.cursor) break;
    cursor = res.cursor;
  }
  return total;
}
async function handleSubscribe(request, env, origin) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (!env.NAMECRAFT_KV) return json({ ok: false, error: "kv_not_bound" }, 500, origin);
  const ip = request.headers.get("CF-Connecting-IP") || "anon";
  if (!checkRate(ip, subRateMap, SUB_RATE_LIMIT)) return json({ ok: false, error: "rate_limited" }, 429, origin);
  const parsed = await readJsonBody(request, 4096);
  if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, origin);
  const email = normalizeEmail(parsed.body.email);
  if (!validEmail(email)) return json({ ok: false, error: "invalid_email" }, 400, origin);
  const lang = ["ko", "en"].indexOf(parsed.body.lang) !== -1 ? parsed.body.lang : "ko";
  const key = "sub:" + email;
  let existing = null;
  try { existing = await env.NAMECRAFT_KV.get(key, "json"); } catch (_) {}
  const now = new Date().toISOString();
  let duplicate = false;
  if (existing) {
    duplicate = true;
    if (existing.lang !== lang) {
      existing.lang = lang; existing.updatedAt = now;
      try { await env.NAMECRAFT_KV.put(key, JSON.stringify(existing)); } catch (_) {}
    }
  } else {
    await env.NAMECRAFT_KV.put(key, JSON.stringify({ email, lang, topics: ["namecraft-updates"], source: "namecraft", createdAt: now, updatedAt: now }));
  }
  let total = 0;
  try { total = await subscriberCount(env); } catch (_) {}
  return json({ ok: true, subscribed: true, duplicate, email, total_subscribers: total }, 200, origin);
}
async function handleSponsorInquiry(request, env, origin) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, origin);
  if (!env.NAMECRAFT_KV) return json({ ok: false, error: "kv_not_bound" }, 500, origin);
  const ip = request.headers.get("CF-Connecting-IP") || "anon";
  if (!checkRate(ip, sponsorRateMap, SPONSOR_RATE_LIMIT)) return json({ ok: false, error: "rate_limited" }, 429, origin);
  const parsed = await readJsonBody(request, 8192);
  if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, origin);
  const company = cleanText(parsed.body.company, 120);
  const email = normalizeEmail(parsed.body.email);
  const message = cleanText(parsed.body.message, 1500);
  const AREAS = ["slot", "plan", "other"];
  const area = AREAS.indexOf(parsed.body.area) !== -1 ? parsed.body.area : "other";
  const lang = ["ko", "en"].indexOf(parsed.body.lang) !== -1 ? parsed.body.lang : "ko";
  if (company.length < 1) return json({ ok: false, error: "invalid_company" }, 400, origin);
  if (!validEmail(email)) return json({ ok: false, error: "invalid_email" }, 400, origin);
  if (message.length < 2) return json({ ok: false, error: "invalid_message" }, 400, origin);
  const id = "sp_" + Date.now().toString(36) + "_" + randomHex(5);
  const record = { id, company, email, area, message, lang, source: "namecraft", createdAt: new Date().toISOString() };
  await env.NAMECRAFT_KV.put("sponsor:" + id, JSON.stringify(record));
  return json({ ok: true, received: true, id, mailto: SPONSOR_EMAIL }, 200, origin);
}

/* ================================================================== router */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = corsOrigin(request);

    /* passkey admin + VIP invite links */
    const adminApiRes = await adminSuite.handleApi(request, env, url);
    if (adminApiRes) return adminApiRes;
    const adminDocRes = await adminSuite.handleDocument(request, env, url);
    if (adminDocRes) return adminDocRes;

    if (url.pathname === "/api/health") {
      return json({
        ok: true,
        service: "namecraft",
        ai_providers: AI_PROVIDERS.map((p) => p.id),
        builtin_engine: true,
        workers_ai_configured: !!(env && (env.AI || env.CLOUDFLARE_WORKERS_AI_TOKEN)),
        kv_bound: !!(env && env.NAMECRAFT_KV),
        subscribe_configured: !!(env && env.NAMECRAFT_KV),
        sponsor_configured: !!(env && env.NAMECRAFT_KV),
        auth_configured: !!(env && env.AUTH_SECRET && env.NAMECRAFT_KV),
        trial_limits: TRIAL_LIMITS,
        sponsor_email: SPONSOR_EMAIL,
        admin_configured: !!(env && env.NAMECRAFT_KV && env.ADMIN_SETUP_TOKEN && (env.AUTH_SECRET || env.ADMIN_SESSION_SECRET)),
        vip_configured: !!(env && env.NAMECRAFT_KV && (env.AUTH_SECRET || env.ADMIN_SESSION_SECRET))
      }, 200, origin);
    }

    if (url.pathname.indexOf("/api/auth/") === 0 || url.pathname === "/api/trial") {
      return handleAuthRoute(request, url, env, origin);
    }
    if (url.pathname === "/api/generate") {
      if (request.method === "OPTIONS") return preflight(origin);
      return handleGenerate(request, env, origin);
    }

    if (url.pathname === "/api/subscribe") {
      if (request.method === "OPTIONS") return preflight(origin);
      return handleSubscribe(request, env, origin);
    }

    if (url.pathname === "/api/sponsor-inquiry") {
      if (request.method === "OPTIONS") return preflight(origin);
      return handleSponsorInquiry(request, env, origin);
    }

    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return json({ ok: false, error: "not_found" }, 404, "");
  }
};
