# NameCraft — 올인원 AI 네이밍 스튜디오

- **라이브**: https://yjun-namecraft.pages.dev/
- **저장소**: https://github.com/buriburiyj/namecraft
- **스택**: 순수 HTML/CSS/JS(외부 CDN 0개) + Cloudflare Pages Functions(`_worker.js`) + KV `NAMECRAFT_KV`
- **비용**: 0원 · 카드 불필요 · 로그인 없이 바로 사용

앱·유튜브 채널·게임 닉네임·GitHub 프로젝트·팀·동아리·자유 주제까지, 원하는 **스타일·글자수·언어·키워드**에 딱 맞는 이름을 1회 10개씩 지어 주는 무료 웹앱입니다.

## 기능

- **카테고리 6종**: 서비스·앱 / 유튜브·채널 / 게임 닉네임 / GitHub·프로젝트 / 팀·동아리 / 자유 주제
- **스타일 프리셋 6종(복수 선택)**: 3~4글자 영어 · 감성 한국어 · 1020 밈·병맛 · 프로페셔널·테크 · 두 단어 합성 · 판타지·사이버
- **세부 옵션**: 글자수(짧음/보통/김) · 언어(영어/한국어/혼합) · 키워드·분위기 · 제외할 단어
- **결과 카드(1회 10개)**: 이름, 1줄 의미/포인트, 발음·느낌 태그, 원클릭 복사, 찜(★ `localStorage`), 빠른 중복 확인(YouTube · GitHub · `.com` RDAP), 전체 복사·공유 텍스트 복사
- **찜 보관함**: 브라우저 `localStorage`에 저장, 모달에서 복사·삭제·전체 복사·비우기
- **이메일 구독 패널 · 스폰서 문의 모달**: `POST /api/subscribe`, `POST /api/sponsor-inquiry` → KV `NAMECRAFT_KV` (문의 메일 `buriburiyejun@gmail.com`)
- **PWA**: `manifest.webmanifest`, `sw.js`, iOS/안드로이드 설치 배너(오버레이보다 낮은 z-index, 배너 표시 중 `body.pwa-visible` 하단 여백)
- **SEO**: title/description, OG·Twitter Card, canonical·hreflang, JSON-LD `WebApplication`, `sitemap.xml`, `robots.txt`, `og-image.png`
- **테마**: 다크/라이트(`data-theme`, `localStorage`) · **언어**: KO/EN(`?lang=en`)
- **크로스 프로모**: `free-ai` · `free-stack` · `SafeKit` · `Yjun Play` · `Yjun Lab`

## 이름 생성 백엔드 (`POST /api/generate`)

요청: `{category, styles[], length, lang, keywords, exclude, count, ui}` → 응답: `{ok, names:[{name, meaning, tags[]}], engine, provider, ms}`

무료 AI 폴백 체인(항상 8~10개 반환):

1. **Cloudflare Workers AI** — `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (Pages 시크릿 `CLOUDFLARE_WORKERS_AI_TOKEN`, 또는 `AI` 바인딩)
2. **Kilo AI Gateway** — `upstage/solar-mini-4-5-free` (키 없음)
3. **Pollinations** — `https://text.pollinations.ai/openai/chat/completions` (키 없음, 현재 익명 한도 빡빡)
4. **OVHcloud AI Endpoints** — `gpt-oss-120b` (키 없음)
5. **내장 엔진** — 음절·어근 조합 + 스타일 규칙 엔진. 어떤 외부 API가 느리거나 실패해도 즉시 10개를 반환하며, UI에 `AI 생성 · provider` / `내장 엔진`을 조용히 표시

`engine`: `ai` (AI 8개 이상) · `ai+builtin` (AI 일부 + 내장 보충) · `builtin`

## API 요약

| Method | Path | 설명 |
|---|---|---|
| POST | `/api/generate` | 이름 생성 (IP당 45회/분) |
| POST | `/api/subscribe` | `{email, lang}` → `sub:<email>` |
| POST | `/api/sponsor-inquiry` | `{company, email, area, message, lang}` → `sponsor:<id>` |
| GET | `/api/health` | 설정 상태 확인 |

## 부분 로그인 게이트 (게스트 체험 → 로그인)

- **비로그인(게스트)**: 이름 생성 **2회**까지 무료 체험. 상단 배지(`체험 2/2 남음`)로 남은 횟수 표시. 횟수를 다 쓰면 다음 생성 클릭 시 로그인/가입 모달이 열립니다.
- **로그인 후**: 무제한 생성 · 즐겨찾기 · `.txt` 다운로드 · 찜 보관함 사용. 헤더에 이메일 앞자리 + `로그아웃`.
- **비로그인 차단 버튼**: 즐겨찾기(찜), `.txt` 다운로드, 찜 보관함 열기 → 로그인 모달과 한 줄 안내(`로그인하면 영구 저장 & 무제한 사용`). **전체 복사 · 공유 텍스트 복사**는 게스트 결과에서도 허용.
- **서버 검증**: `_worker.js`가 `POST /api/generate`에서 `Authorization: Bearer <세션>` 검증. 게스트는 IP 해시 기준 KST 하루 2회 소프트 카운트(KV `trial:generate:<YYYY-MM-DD>:<ipHash>`, 성공 응답 때만 1 write) — `localStorage`를 비워도 우회되지 않고 KV 쓰기도 최소화. 남은 횟수는 `GET /api/trial`.
- **인증**: 이메일+비밀번호 회원가입/로그인. 비밀번호는 PBKDF2-SHA256(100,000회, 랜덤 salt)로만 저장, 세션은 HMAC-SHA256 서명 토큰(30일, `AUTH_SECRET`). KV `user:<email>`.

| Method | Path | 설명 |
|---|---|---|
| POST | `/api/auth/signup` | `{email, password}` → 계정 생성 + 세션 토큰 |
| POST | `/api/auth/login` | `{email, password}` → 세션 토큰 |
| POST | `/api/auth/logout` | Bearer 토큰 무효화(`pv` 증가) |
| GET | `/api/auth/me` | Bearer 토큰 검증 → `{ok, email}` |
| GET | `/api/trial` | 게스트 남은 체험 횟수(로그인 시 `guest:false`) |

## 배포 (Cloudflare Pages)

```bash
# 최초 1회: Pages 프로젝트·시크릿
export CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" CLOUDFLARE_ACCOUNT_ID=0fec19519f94f0ce7252c655bc80a3dc
printf '%s' "$CLOUDFLARE_WORKERS_AI_TOKEN" | npx wrangler pages secret put CLOUDFLARE_WORKERS_AI_TOKEN --project-name yjun-namecraft
# 로그인 세션 서명 키 (임의의 64자 hex, 값은 출력하지 않음)
openssl rand -hex 32 | npx wrangler pages secret put AUTH_SECRET --project-name yjun-namecraft

# 배포
npx wrangler pages deploy public --project-name yjun-namecraft --branch main

# 검증 (Playwright)
python3 scripts/verify.py --base https://yjun-namecraft.pages.dev/
```

- KV 바인딩 `NAMECRAFT_KV` (`wrangler.toml`, id `86e6199ac89a42588ce68662612d68c8`)
- 변수: `CLOUDFLARE_ACCOUNT_ID`, `SPONSOR_EMAIL`

## 구조

```
public/
  index.html            # 스튜디오 UI + SEO + 오버레이 3종 + PWA 배너
  assets/styles.css     # 다크/라이트 디자인 시스템
  assets/i18n.js        # KO/EN 문자열 테이블 (NC_I18N)
  assets/app.js         # 폼·생성·카드·찜·구독·스폰서·PWA·테마
  _worker.js            # /api/generate + 무료 AI 체인 + 내장 엔진 + /api/auth/*·/api/trial + /api/subscribe·sponsor-inquiry·health
  manifest.webmanifest  # PWA
  sw.js                 # 앱 셸 오프라인 캐시
  icons/, og-image.png, robots.txt, sitemap.xml, _headers, _routes.json
scripts/
  make_assets.py        # 아이콘·og-image 생성
  verify.py             # Playwright 실배포 검증 (데스크톱 1280×800 · 모바일 390×844)
  verify_auth.py        # 부분 로그인 게이트 실배포 검증 (+테스트 KV 정리)
# 참고: verify.py는 게이트 도입 전 기준(비로그인 찜 가정)이라 찜·다운로드 항목은 verify_auth.py로 확인합니다.
```
