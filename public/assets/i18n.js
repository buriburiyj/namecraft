/* NameCraft i18n — one table, every entry is [ko, en]. */
(function () {
  var RAW = {
    /* ---------- skip link / header ---------- */
    skip_link: ["본문으로 건너뛰기", "Skip to content"],
    close_label: ["닫기", "Close"],
    yt_cta: ["▶ Yjun Lab", "▶ Yjun Lab"],
    fav_title: ["찜 보관함", "Saved names"],
    theme_label: ["테마 전환", "Toggle theme"],
    lang_label: ["언어 선택", "Choose language"],

    /* ---------- hero ---------- */
    hero_badge: ["2회 무료 체험 · 설치 없음", "2 free tries · no install"],
    hero_title_1: ["원하는 스타일로 딱 맞는", "A name that fits"],
    hero_title_2: ["이름을 지어 드려요", "the style you want"],
    hero_sub: [
      "앱·채널·게임·GitHub·팀·캐릭터까지. 스타일과 글자수만 고르면 1회 10개를 뽑아 드려요.",
      "Apps, channels, games, GitHub, teams, characters — pick a style and length, get 10 names per try."
    ],
    stat_1: ["⚡ 1회 10개", "⚡ 10 names per try"],
    stat_2: ["🎨 6가지 스타일", "🎨 6 styles"],
    stat_3: ["★ 찜 보관함", "★ Saved names"],
    ex_label: ["예시로 바로 해보기", "Try an example"],
    ex1: ["🐱 고양이 사진 앱", "🐱 Cat photo app"],
    ex2: ["🌙 새벽 감성 유튜브", "🌙 Dawn mood YouTube"],
    ex3: ["🎮 밈 게임 닉네임", "🎮 Meme game nickname"],
    ex4: ["💻 coffee GitHub 프로젝트", "💻 Coffee GitHub project"],

    /* ---------- studio ---------- */
    studio_title: ["네이밍 스튜디오", "Naming studio"],
    sec_target: ["무엇의 이름인가요?", "What are you naming?"],
    cat_app: ["서비스·앱", "App / service"],
    cat_youtube: ["유튜브·채널", "YouTube / channel"],
    cat_game: ["게임 닉네임", "Game nickname"],
    cat_github: ["GitHub·프로젝트", "GitHub / project"],
    cat_team: ["팀·동아리", "Team / club"],
    cat_free: ["자유 주제", "Anything"],
    sec_style: ["스타일", "Style"],
    style_optional: ["(여러 개 가능)", "(pick any)"],
    st_short_en: ["3~4글자 영어", "3–4 letter English"],
    st_emotional_ko: ["감성 한국어", "Emotional Korean"],
    st_meme: ["1020 밈·병맛", "Gen-Z meme"],
    st_pro: ["프로페셔널·테크", "Pro / tech"],
    st_compound: ["두 단어 합성", "Two-word compound"],
    st_fantasy: ["판타지·사이버", "Fantasy / cyber"],
    style_hint: [
      "여러 개 고르면 골고루 섞어요. 아무것도 안 고르면 언어에 맞게 자동으로 골라요.",
      "Pick several to mix them. Leave empty and we'll choose by language."
    ],
    sec_options: ["세부 설정", "Fine-tune"],
    opt_length: ["글자수", "Length"],
    len_short: ["짧음", "Short"],
    len_medium: ["보통", "Medium"],
    len_long: ["김", "Long"],
    lenhint_short: ["영어 3~5글자 · 한국어 2~3음절", "3–5 English letters · 2–3 Korean syllables"],
    lenhint_medium: ["영어 5~9글자 · 한국어 4~5음절", "5–9 English letters · 4–5 Korean syllables"],
    lenhint_long: ["영어 8글자+ · 한국어 6음절+", "8+ English letters · 6+ Korean syllables"],
    opt_lang: ["언어", "Language"],
    lang_en: ["영어", "English"],
    lang_ko: ["한국어", "Korean"],
    lang_mixed: ["혼합", "Mixed"],
    opt_keywords: ["키워드·분위기", "Keywords / mood"],
    kw_ph: ["예: 고양이, 새벽 감성, coffee", "e.g. cat, dawn mood, coffee"],
    opt_exclude: ["제외할 단어", "Words to avoid"],
    ex_ph: ["예: shop, 코딩", "e.g. shop, co"],
    gen_btn: ["✨ 이름 10개 뽑기", "✨ Generate 10 names"],
    gen_again: ["🔄 다시 뽑기", "🔄 Re-roll"],
    gen_busy: ["이름 짓는 중…", "Naming…"],
    reset_btn: ["초기화", "Reset"],
    privacy_note: [
      "체험 2회 무료 · 로그인하면 무제한·저장 · 입력한 내용은 이름을 짓는 데에만 쓰여요.",
      "2 free tries · Sign in for unlimited use and saving · your input is only used to generate names."
    ],

    /* ---------- results ---------- */
    res_title: ["추천 이름", "Name ideas"],
    res_meta: ["{target} · {styles}", "{target} · {styles}"],
    res_meta_nostyle: ["{target} · {auto}", "{target} · {auto}"],
    auto_style: ["자동 스타일", "auto style"],
    engine_ai: ["⚡ AI 생성 · {provider}", "⚡ AI generated · {provider}"],
    engine_mix: ["⚡ AI + 내장 엔진", "⚡ AI + built-in engine"],
    engine_builtin: ["⚙ 내장 엔진 · 즉시 생성", "⚙ Built-in engine · instant"],
    copy_all: ["전체 복사", "Copy all"],
    share_copy: ["공유 텍스트 복사", "Copy share text"],
    download_txt: ["📥 .txt 다운로드", "📥 Download .txt"],
    gen_loading: ["이름을 짓고 있어요…", "Dreaming up names…"],
    gen_loading_sub: [
      "AI가 스타일과 글자수에 맞춰 고르는 중이에요.",
      "Matching your style and length right now."
    ],
    gen_error: [
      "이름을 가져오지 못했어요. 잠시 후 다시 시도해 주세요.",
      "Couldn't fetch names. Please try again in a moment."
    ],
    gen_rate: ["요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.", "Too many requests — try again in a moment."],
    retry: ["다시 시도", "Try again"],
    card_copy: ["복사", "Copy"],
    card_copied: ["복사됨", "Copied"],
    card_fav: ["찜", "Save"],
    card_faved: ["찜됨", "Saved"],
    card_remove: ["삭제", "Remove"],

    /* ---------- favorites modal ---------- */
    fav_desc: ["마음에 든 이름은 이 브라우저에 저장돼요.", "Saved in this browser only."],
    fav_empty: ["아직 찜한 이름이 없어요. 카드의 ☆를 눌러 보세요.", "No saved names yet. Tap ☆ on a card."],
    fav_copy_all: ["전체 복사", "Copy all"],
    fav_clear: ["비우기", "Clear"],
    fav_remove: ["삭제", "Remove"],

    /* ---------- subscribe ---------- */
    sub_title: ["새 스타일·기능이 나오면 한 줄로 알려드려요", "Get a one-line note when new styles drop"],
    sub_desc: ["이메일 주소만 남겨 주세요. 업데이트 소식 때만 보내요.", "Just your email — only when there's an update."],
    sub_ph: ["이메일 주소", "Email address"],
    sub_btn: ["구독", "Subscribe"],
    sub_sending: ["보내는 중…", "Sending…"],
    sub_ok: ["구독 완료! 새 소식이 생기면 알려드릴게요.", "Subscribed! We'll let you know when something new drops."],
    sub_dup: ["이미 구독 중이에요. 고마워요!", "You're already subscribed. Thanks!"],
    sub_invalid: ["이메일 주소를 확인해 주세요.", "Please check your email address."],
    sub_err: ["구독 신청에 실패했어요. 잠시 후 다시 시도해 주세요.", "Couldn't subscribe. Please try again."],

    /* ---------- sponsor ---------- */
    sponsor_banner_title: ["이 자리에 당신의 브랜드를", "Put your brand right here"],
    sponsor_banner_desc: ["NameCraft 방문자에게 브랜드·서비스를 노출해 보세요.", "Show your brand to NameCraft visitors."],
    sponsor_banner_btn: ["스폰서 문의", "Sponsor inquiry"],
    sp_source_open: ["스폰서·광고 문의", "Sponsor / ad inquiry"],
    sp_title: ["스폰서·광고 문의", "Sponsor & ad inquiry"],
    sp_desc: [
      "NameCraft에 브랜드 노출을 제안하고 싶다면 아래 양식을 보내 주세요. 같은 내용이 buriburiyejun@gmail.com으로도 전달됩니다.",
      "Want to feature your brand on NameCraft? Send the form below. The same details also go to buriburiyejun@gmail.com."
    ],
    sp_company: ["회사·브랜드명", "Company / brand"],
    sp_email: ["회신 이메일", "Reply email"],
    sp_area: ["희망 영역", "Area of interest"],
    sp_area_slot: ["카테고리 스폰서", "Category sponsor"],
    sp_area_plan: ["기능 제안·제휴", "Feature idea / partnership"],
    sp_area_other: ["기타 제안", "Other"],
    sp_message: ["문의 내용", "Message"],
    sp_submit: ["문의 보내기", "Send inquiry"],
    sp_sending: ["보내는 중…", "Sending…"],
    sp_ok: ["문의가 접수됐어요. 남겨 주신 이메일로 답장드릴게요.", "Inquiry received. We'll reply to your email."],
    sp_err: ["문의 전송에 실패했어요. 메일로 보내 주세요.", "Couldn't send. Please use email instead."],
    sp_required: ["회사명·이메일·내용을 모두 입력해 주세요.", "Please fill in company, email and message."],
    sp_email_invalid: ["이메일 주소를 확인해 주세요.", "Please check your email address."],
    sp_mailto: ["또는 buriburiyejun@gmail.com으로 메일 보내기", "Or email buriburiyejun@gmail.com"],

    /* ---------- footer ---------- */
    cross_more: ["Yjun Lab의 다른 서비스", "More from Yjun Lab"],
    foot_note: ["NameCraft · 원하는 스타일로 딱 맞는 이름을 짓는 무료 네이밍 스튜디오", "NameCraft · A free naming studio for names that fit your style"],
    foot_made: ["만든 사람: 최예준 · 문의 buriburiyejun@gmail.com", "Made by Choi Yejun · Contact buriburiyejun@gmail.com"],
    foot_disclaimer: ["이름의 상표권·도메인 취득 가능 여부는 직접 확인해 주세요.", "Please double-check trademarks and domain availability yourself."],

    /* ---------- PWA ---------- */
    pwa_text: ["NameCraft를 앱처럼 빠르게 열기", "Open NameCraft like an app"],
    pwa_install: ["📲 앱으로 설치", "📲 Install app"],
    pwa_ios: ["📲 홈 화면에 추가", "📲 Add to Home Screen"],
    pwa_ios_toast: ["Safari 공유 버튼 → '홈 화면에 추가'를 눌러 주세요.", "Tap Share in Safari → 'Add to Home Screen'."],

    /* ---------- toast ---------- */
    toast_copied: ["복사했어요!", "Copied!"],
    toast_copy_fail: ["복사에 실패했어요. 길게 눌러 직접 복사해 주세요.", "Copy failed. Long-press to copy manually."],
    toast_fav_added: ["찜 보관함에 담았어요 ★", "Saved ★"],
    toast_fav_removed: ["찜 보관함에서 뺐어요", "Removed from saved"],
    toast_fav_cleared: ["찜 보관함을 비웠어요", "Saved list cleared"],
    toast_fav_empty: ["복사할 이름이 없어요", "Nothing to copy yet"],
    toast_downloaded: ["파일을 저장했어요", "File saved"],

    /* ---------- share text ---------- */
    share_head: ["✦ NameCraft가 지어준 이름", "✦ Names from NameCraft"],
    share_foot: ["직접 뽑아보기 → https://yjun-namecraft.pages.dev/", "Try it yourself → https://yjun-namecraft.pages.dev/"],

    /* ---------- auth + guest trial ---------- */
    auth_login_btn: ["로그인", "Sign in"],
    auth_logout_btn: ["로그아웃", "Sign out"],
    auth_tab_login: ["로그인", "Sign in"],
    auth_tab_signup: ["회원가입", "Sign up"],
    auth_title_login: ["로그인", "Sign in"],
    auth_title_signup: ["회원가입", "Create account"],
    auth_submit_login: ["로그인하고 계속하기", "Sign in and continue"],
    auth_submit_signup: ["가입하고 시작하기", "Sign up and start"],
    auth_working: ["처리 중…", "Working…"],
    auth_sub: ["로그인하면 영구 저장 & 무제한 사용", "Sign in for permanent saving & unlimited use"],
    auth_sub_trial: ["무료 체험을 다 썼어요 · 로그인하면 영구 저장 & 무제한 사용", "You've used all free trial runs · Sign in for permanent saving & unlimited use"],
    auth_email: ["이메일", "Email"],
    auth_email_ph: ["you@example.com", "you@example.com"],
    auth_password: ["비밀번호", "Password"],
    auth_password_ph: ["6자 이상", "6+ characters"],
    auth_note: [
      "비밀번호는 암호화되어 저장돼요. 이메일은 로그인·보관함 용도로만 씁니다.",
      "Your password is stored encrypted. Your email is used only for sign-in and your saved names."
    ],
    auth_err_email: ["이메일 형식을 확인해 주세요.", "Please check your email address."],
    auth_err_short: ["비밀번호는 6자 이상이어야 해요.", "Password must be at least 6 characters."],
    auth_err_password: ["비밀번호를 입력해 주세요.", "Please enter your password."],
    auth_err_taken: ["이미 가입된 이메일이에요. 로그인으로 전환해 주세요.", "This email is already registered. Switch to Sign in."],
    auth_err_bad: ["이메일 또는 비밀번호가 맞지 않아요.", "Email or password doesn't match."],
    auth_err_rate: ["요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.", "Too many requests. Please try again in a moment."],
    auth_err_unavailable: ["로그인 기능을 준비 중이에요. 잠시 후 다시 시도해 주세요.", "Sign-in isn't ready yet. Please try again shortly."],
    auth_err_network: ["연결에 실패했어요. 다시 시도해 주세요.", "Connection failed. Please try again."],
    auth_err_generic: ["처리에 실패했어요. 다시 시도해 주세요.", "Something went wrong. Please try again."],
    auth_toast_welcome: ["로그인 완료 · 이제 무제한으로 쓸 수 있어요", "Signed in · Unlimited use unlocked"],
    auth_toast_logout: ["로그아웃됐어요", "Signed out"],
    trial_badge: ["체험 {n}/{max} 남음", "Trial {n}/{max} left"],
    trial_badge_empty: ["체험 0/{max} 남음 · 로그인하기", "Trial 0/{max} left · Sign in"],
    trial_badge_aria: ["무료 체험 남은 횟수 · 로그인 열기", "Free trial runs left · open sign-in"],

    /* ---------- VIP pass ---------- */
    vip_chip_title: ["VIP 모드 · 광고·홍보 숨김 ({label})", "VIP mode · ads & promos hidden ({label})"],
    vip_notice_invalid: ["VIP 링크를 찾을 수 없어요. 일반 모드로 계속 이용할 수 있어요.", "We couldn't find that VIP link. You can keep using the site in normal mode."],
    vip_notice_used: ["이 VIP 링크는 이미 다른 기기에서 사용됐어요. 일반 모드로 계속 이용할 수 있어요.", "This VIP link was already claimed on another device. You can keep using the site in normal mode."],
    vip_notice_expired: ["VIP 링크가 만료됐어요. 일반 모드로 계속 이용할 수 있어요.", "This VIP link has expired. You can keep using the site in normal mode."],
    vip_notice_revoked: ["이 VIP 링크는 회수됐어요. 일반 모드로 계속 이용할 수 있어요.", "This VIP link was revoked. You can keep using the site in normal mode."]
  };

  var lang = "ko";

  function t(key, vars) {
    var row = RAW[key];
    var s = row ? row[lang === "en" ? 1 : 0] || row[0] : key;
    if (vars) {
      s = s.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? vars[k] : "{" + k + "}"; });
    }
    return s;
  }

  function applyI18n(root) {
    var r = root || document;
    r.querySelectorAll("[data-i18n]").forEach(function (n) { n.textContent = t(n.getAttribute("data-i18n")); });
    r.querySelectorAll("[data-i18n-ph]").forEach(function (n) { n.setAttribute("placeholder", t(n.getAttribute("data-i18n-ph"))); });
    r.querySelectorAll("[data-i18n-aria]").forEach(function (n) { n.setAttribute("aria-label", t(n.getAttribute("data-i18n-aria"))); });
    r.querySelectorAll("[data-i18n-title]").forEach(function (n) { n.setAttribute("title", t(n.getAttribute("data-i18n-title"))); });
  }

  window.NC_I18N = {
    RAW: RAW,
    t: t,
    apply: applyI18n,
    getLang: function () { return lang; },
    setLang: function (l) { lang = l === "en" ? "en" : "ko"; }
  };
})();
