/* NameCraft — studio form, generate API, result cards, favorites (localStorage), subscribe, sponsor, PWA, theme & i18n */
(function () {
  "use strict";
  var I18N = window.NC_I18N;
  var t = I18N.t;
  var SITE = "https://yjun-namecraft.pages.dev/";
  var SPONSOR_EMAIL = "buriburiyejun@gmail.com";
  var STORE = { favs: "nc_favs", theme: "nc_theme", lang: "nc_lang", form: "nc_form", pwa: "nc_pwa_dismissed" };
  var PROVIDER_NAMES = { "workers-ai": "Workers AI", "kilo": "Kilo AI", "pollinations": "Pollinations", "ovh": "OVHcloud", "builtin": "Built-in" };
  var CAT_KEY = { app: "cat_app", youtube: "cat_youtube", game: "cat_game", github: "cat_github", team: "cat_team", free: "cat_free" };
  var STYLE_KEY = {
    "short-en": "st_short_en", "emotional-ko": "st_emotional_ko", "meme-1020": "st_meme",
    "pro-tech": "st_pro", "compound": "st_compound", "fantasy-cyber": "st_fantasy"
  };
  var STYLE_KEYS = Object.keys(STYLE_KEY);
  var EXAMPLES = {
    ex1: { category: "app", styles: ["short-en", "compound"], length: "short", lang: "mixed", keywords: "고양이 사진", exclude: "" },
    ex2: { category: "youtube", styles: ["emotional-ko"], length: "medium", lang: "ko", keywords: "새벽 감성", exclude: "" },
    ex3: { category: "game", styles: ["meme-1020"], length: "short", lang: "ko", keywords: "", exclude: "" },
    ex4: { category: "github", styles: ["pro-tech", "compound"], length: "medium", lang: "en", keywords: "coffee", exclude: "" }
  };
  var DEFAULTS = { category: "app", styles: [], length: "medium", langMode: "mixed", keywords: "", exclude: "" };

  var state = {
    lang: "ko",
    theme: "dark",
    category: "app",
    styles: [],
    length: "medium",
    langMode: "mixed",
    keywords: "",
    exclude: "",
    results: [],
    engine: null,
    provider: null,
    lastReq: null,
    loading: false,
    reqSeq: 0,
    favs: [],
    pwaMode: null
  };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function loadJSON(key, fb) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fb; } catch (_) { return fb; }
  }
  function saveJSON(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {} }
  function favKey(name) { return String(name || "").trim().toLowerCase(); }
  function findFav(name) {
    var k = favKey(name);
    for (var i = 0; i < state.favs.length; i++) if (favKey(state.favs[i].name) === k) return i;
    return -1;
  }

  /* ================================================================ clipboard */
  function legacyCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.left = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (_) {}
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  var toastTimer = null;
  function showToast(text) {
    var node = $("toast");
    node.textContent = text;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.hidden = true; }, 2600);
  }

  /* ================================================================ theme & language */
  function setTheme(th) {
    state.theme = th === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    try { localStorage.setItem(STORE.theme, state.theme); } catch (_) {}
    updateThemeUI();
  }
  function updateThemeUI() {
    if ($("themeIcon")) $("themeIcon").textContent = state.theme === "dark" ? "☀️" : "🌙";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", state.theme === "dark" ? "#070a16" : "#f4f6fd");
  }
  function setLang(l) {
    state.lang = l === "en" ? "en" : "ko";
    I18N.setLang(state.lang);
    try { localStorage.setItem(STORE.lang, state.lang); } catch (_) {}
    applyLangUI();
  }
  function applyLangUI() {
    document.documentElement.lang = state.lang;
    I18N.apply(document);
    document.querySelectorAll(".lang-switch button").forEach(function (b) {
      var on = b.getAttribute("data-lang") === state.lang;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    updateThemeUI();
    updateLenHint();
    updateFavUI();
    updateGenBtn();
    updatePwaText();
    if (state.results.length && !state.loading) renderResultsDOM();
    if (!$("favOverlay").hidden) renderFavList();
  }

  /* ================================================================ studio form */
  function saveForm() {
    saveJSON(STORE.form, { category: state.category, styles: state.styles, length: state.length, langMode: state.langMode });
  }
  function syncFormUI() {
    document.querySelectorAll("#catGroup .cat-btn").forEach(function (b) {
      b.setAttribute("aria-checked", String(b.getAttribute("data-cat") === state.category));
    });
    document.querySelectorAll("#styleGroup .chip-btn").forEach(function (b) {
      b.setAttribute("aria-pressed", String(state.styles.indexOf(b.getAttribute("data-style")) !== -1));
    });
    document.querySelectorAll("#lenGroup button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-len") === state.length));
    });
    document.querySelectorAll("#langGroup button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-langmode") === state.langMode));
    });
    if ($("kwInput").value !== state.keywords) $("kwInput").value = state.keywords;
    if ($("exInput").value !== state.exclude) $("exInput").value = state.exclude;
    updateLenHint();
  }
  function updateLenHint() {
    var hint = $("lenHint");
    if (hint) hint.textContent = t("lenhint_" + state.length);
  }
  function loadForm() {
    var saved = loadJSON(STORE.form, null);
    var src = (saved && typeof saved === "object") ? saved : DEFAULTS;
    state.category = CAT_KEY[src.category] ? src.category : DEFAULTS.category;
    state.styles = Array.isArray(src.styles) ? src.styles.filter(function (s) { return STYLE_KEYS.indexOf(s) !== -1; }).slice(0, 6) : [];
    state.length = (src.length === "short" || src.length === "long") ? src.length : "medium";
    state.langMode = (src.langMode === "en" || src.langMode === "ko") ? src.langMode : "mixed";
  }
  function resetForm() {
    state.category = DEFAULTS.category;
    state.styles = [];
    state.length = DEFAULTS.length;
    state.langMode = DEFAULTS.langMode;
    state.keywords = "";
    state.exclude = "";
    state.results = [];
    state.engine = null;
    state.lastReq = null;
    $("resultsSection").hidden = true;
    $("resultsGrid").innerHTML = "";
    saveForm();
    syncFormUI();
    updateGenBtn();
  }

  /* ================================================================ generate */
  function showResultsShell(mode) {
    var sec = $("resultsSection");
    sec.hidden = false;
    $("resultsLoading").hidden = mode !== "loading";
    $("resultsError").hidden = mode !== "error";
    if (mode === "loading") $("resultsGrid").innerHTML = "";
    var hideActions = mode === "loading";
    $("copyAllBtn").hidden = hideActions || !state.results.length;
    $("shareCopyBtn").hidden = hideActions || !state.results.length;
    $("engineBadge").hidden = hideActions || !state.engine;
  }
  function setBusy(on) {
    state.loading = !!on;
    $("genBtn").disabled = !!on;
    updateGenBtn();
  }
  function updateGenBtn() {
    var txt = $("genBtnText");
    if (!txt) return;
    if (state.loading) txt.textContent = t("gen_busy");
    else txt.textContent = t(state.results.length ? "gen_again" : "gen_btn");
  }
  function scrollToResults() {
    try {
      var sec = $("resultsSection");
      if (sec && !sec.hidden) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (_) {}
  }
  function generate() {
    var req = {
      category: state.category,
      styles: state.styles.slice(),
      length: state.length,
      lang: state.langMode,
      keywords: state.keywords.trim(),
      exclude: state.exclude.trim(),
      count: 10,
      ui: state.lang
    };
    state.reqSeq++;
    var mySeq = state.reqSeq;
    saveForm();
    setBusy(true);
    $("resultMeta").textContent = t("gen_loading");
    $("engineBadge").hidden = true;
    showResultsShell("loading");
    scrollToResults();

    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var to = setTimeout(function () { if (ctrl) ctrl.abort(); }, 34000);
    fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (res) {
        return res.json().then(function (d) { return { status: res.status, data: d }; })
          .catch(function () { return { status: res.status, data: {} }; });
      })
      .then(function (out) {
        clearTimeout(to);
        if (mySeq !== state.reqSeq) return;
        setBusy(false);
        var d = out.data || {};
        if (out.status === 200 && d.ok && Array.isArray(d.names) && d.names.length >= 8) {
          state.results = d.names.map(function (n) {
            return { name: String(n.name || "").slice(0, 60), meaning: String(n.meaning || "").slice(0, 200), tags: Array.isArray(n.tags) ? n.tags.slice(0, 3).map(String) : [] };
          }).filter(function (n) { return n.name; });
          state.engine = d.engine || "builtin";
          state.provider = d.provider || "builtin";
          state.lastReq = req;
          renderResultsDOM();
        } else {
          showError(d.error === "rate_limited" ? t("gen_rate") : t("gen_error"));
        }
      })
      .catch(function () {
        clearTimeout(to);
        if (mySeq !== state.reqSeq) return;
        setBusy(false);
        showError(t("gen_error"));
      });
  }
  function showError(msg) {
    showResultsShell("error");
    $("resultsErrorText").textContent = msg || t("gen_error");
    $("resultMeta").textContent = state.lastReq ? resMetaText(state.lastReq) : "";
  }
  function engineText() {
    if (state.engine === "ai") return t("engine_ai", { provider: PROVIDER_NAMES[state.provider] || state.provider || "AI" });
    if (state.engine === "ai+builtin") return t("engine_mix");
    return t("engine_builtin");
  }
  function resMetaText(req) {
    if (!req) return "";
    var target = t(CAT_KEY[req.category] || "cat_free");
    if (!req.styles || !req.styles.length) return t("res_meta_nostyle", { target: target, auto: t("auto_style") });
    var styles = req.styles.map(function (s) { return t(STYLE_KEY[s] || s); }).join(" · ");
    return t("res_meta", { target: target, styles: styles });
  }

  /* ================================================================ result cards */
  function linkBtn(href, label, title) {
    var a = el("a", "check-link");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.title = title || label;
    a.appendChild(el("span", "check-link-dot", "↗"));
    a.appendChild(el("span", "", label));
    return a;
  }
  function makeCard(item, idx) {
    var card = el("article", "name-card");
    card.setAttribute("data-name", item.name);

    var top = el("div", "card-top");
    top.appendChild(el("span", "card-idx", pad2(idx + 1)));
    top.appendChild(el("h3", "card-name", item.name));
    var actions = el("div", "card-actions");
    var favBtn = el("button", "card-btn fav-btn");
    favBtn.type = "button";
    favBtn.setAttribute("data-action", "fav");
    var copyBtn = el("button", "card-btn copy-btn");
    copyBtn.type = "button";
    copyBtn.setAttribute("data-action", "copy");
    copyBtn.textContent = t("card_copy");
    actions.appendChild(favBtn);
    actions.appendChild(copyBtn);
    top.appendChild(actions);
    card.appendChild(top);

    card.appendChild(el("p", "card-meaning", item.meaning || ""));

    if (item.tags && item.tags.length) {
      var tags = el("div", "card-tags");
      item.tags.forEach(function (tg) { tags.appendChild(el("span", "tag", tg)); });
      card.appendChild(tags);
    }

    var links = el("div", "card-links");
    var q = encodeURIComponent(item.name);
    links.appendChild(linkBtn("https://www.youtube.com/results?search_query=" + q, "▶ YouTube", item.name + " on YouTube"));
    links.appendChild(linkBtn("https://github.com/search?q=" + q + "&type=repositories", "GitHub", item.name + " on GitHub"));
    var slug = item.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    var domainHref = slug
      ? "https://rdap.org/domain/" + slug + ".com"
      : "https://www.namecheap.com/domains/registration/results/?domain=" + q;
    links.appendChild(linkBtn(domainHref, ".com", item.name + " .com check"));
    card.appendChild(links);

    updateCardFavState(card, item.name);
    return card;
  }
  function renderResultsDOM() {
    var grid = $("resultsGrid");
    grid.innerHTML = "";
    var frag = document.createDocumentFragment();
    state.results.forEach(function (item, i) { frag.appendChild(makeCard(item, i)); });
    grid.appendChild(frag);
    showResultsShell("results");
    $("engineBadge").textContent = engineText();
    $("resultMeta").textContent = resMetaText(state.lastReq);
    updateGenBtn();
  }
  function updateCardFavState(card, name) {
    var btn = card.querySelector(".fav-btn");
    if (!btn) return;
    var on = findFav(name) !== -1;
    card.classList.toggle("is-fav", on);
    btn.classList.toggle("fav-on", on);
    btn.textContent = on ? "★ " + t("card_faved") : "☆ " + t("card_fav");
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", (on ? t("card_faved") : t("card_fav")) + ": " + name);
  }
  function flashCopied(btn) {
    if (!btn || btn.dataset.flashing === "1") return;
    btn.dataset.flashing = "1";
    btn.classList.add("copied");
    btn.textContent = "✓ " + t("card_copied");
    setTimeout(function () {
      btn.classList.remove("copied");
      btn.textContent = t("card_copy");
      delete btn.dataset.flashing;
    }, 1500);
  }

  /* ================================================================ favorites */
  function loadFavs() {
    var raw = loadJSON(STORE.favs, []);
    if (!Array.isArray(raw)) raw = [];
    state.favs = raw.filter(function (f) { return f && typeof f.name === "string" && f.name.trim(); }).map(function (f) {
      return { name: String(f.name).slice(0, 60), meaning: String(f.meaning || "").slice(0, 200), tags: Array.isArray(f.tags) ? f.tags.slice(0, 3).map(String) : [], ts: Number(f.ts) || Date.now() };
    }).slice(0, 80);
  }
  function saveFavs() { saveJSON(STORE.favs, state.favs); }
  function updateFavUI() {
    $("favCount").textContent = String(state.favs.length);
    $("favOpen").setAttribute("aria-label", t("fav_title") + " (" + state.favs.length + ")");
    document.querySelectorAll("#resultsGrid .name-card").forEach(function (card) {
      updateCardFavState(card, card.getAttribute("data-name"));
    });
    if (!$("favOverlay").hidden) renderFavList();
  }
  function toggleFav(item) {
    var idx = findFav(item.name);
    if (idx >= 0) {
      state.favs.splice(idx, 1);
      showToast(t("toast_fav_removed"));
    } else {
      state.favs.unshift({ name: item.name, meaning: item.meaning || "", tags: (item.tags || []).slice(0, 3), ts: Date.now() });
      if (state.favs.length > 80) state.favs.length = 80;
      showToast(t("toast_fav_added"));
    }
    saveFavs();
    updateFavUI();
  }
  function renderFavList() {
    var list = $("favList");
    list.innerHTML = "";
    if (!state.favs.length) {
      list.appendChild(el("div", "fav-empty", t("fav_empty")));
      return;
    }
    state.favs.forEach(function (f) {
      var row = el("div", "fav-item");
      row.setAttribute("data-name", f.name);
      var main = el("div", "fav-item-main");
      main.appendChild(el("span", "fav-item-name", f.name));
      if (f.meaning) main.appendChild(el("span", "fav-item-meaning", f.meaning));
      row.appendChild(main);
      var acts = el("div", "fav-item-actions");
      var copyBtn = el("button", "card-btn");
      copyBtn.type = "button";
      copyBtn.setAttribute("data-fav-action", "copy");
      copyBtn.textContent = t("card_copy");
      var rmBtn = el("button", "card-btn");
      rmBtn.type = "button";
      rmBtn.setAttribute("data-fav-action", "remove");
      rmBtn.textContent = t("fav_remove");
      rmBtn.setAttribute("aria-label", t("fav_remove") + ": " + f.name);
      acts.appendChild(copyBtn);
      acts.appendChild(rmBtn);
      row.appendChild(acts);
      list.appendChild(row);
    });
  }
  function openFavModal() {
    renderFavList();
    $("favOverlay").hidden = false;
    $("favClose").focus();
  }
  function closeFavModal() { $("favOverlay").hidden = true; }

  /* ================================================================ results actions & delegation */
  function buildShareText() {
    var lines = [t("share_head") + " (" + state.results.length + ")", ""];
    state.results.forEach(function (it, i) {
      lines.push((i + 1) + ". " + it.name + (it.meaning ? " — " + it.meaning : ""));
    });
    lines.push("", t("share_foot"));
    return lines.join("\n");
  }
  function initResultActions() {
    $("resultsGrid").addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-action]") : null;
      if (!btn) return;
      var card = btn.closest(".name-card");
      if (!card) return;
      var name = card.getAttribute("data-name");
      var item = null;
      for (var i = 0; i < state.results.length; i++) if (state.results[i].name === name) { item = state.results[i]; break; }
      if (!item) return;
      var action = btn.getAttribute("data-action");
      if (action === "copy") {
        copyText(item.name).then(function (ok) {
          if (ok) { showToast(t("toast_copied")); flashCopied(btn); } else showToast(t("toast_copy_fail"));
        });
      } else if (action === "fav") {
        toggleFav(item);
      }
    });
    $("copyAllBtn").addEventListener("click", function () {
      if (!state.results.length) { showToast(t("toast_fav_empty")); return; }
      copyText(state.results.map(function (n) { return n.name; }).join("\n")).then(function (ok) {
        showToast(ok ? t("toast_copied") : t("toast_copy_fail"));
      });
    });
    $("shareCopyBtn").addEventListener("click", function () {
      if (!state.results.length) { showToast(t("toast_fav_empty")); return; }
      copyText(buildShareText()).then(function (ok) {
        showToast(ok ? t("toast_copied") : t("toast_copy_fail"));
      });
    });
    $("retryBtn").addEventListener("click", function () { generate(); });
  }

  /* ================================================================ favorites modal events */
  function initFavModal() {
    $("favOpen").addEventListener("click", openFavModal);
    $("favClose").addEventListener("click", closeFavModal);
    $("favOverlay").addEventListener("click", function (ev) { if (ev.target === $("favOverlay")) closeFavModal(); });
    $("favList").addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-fav-action]") : null;
      if (!btn) return;
      var row = btn.closest(".fav-item");
      if (!row) return;
      var name = row.getAttribute("data-name");
      var act = btn.getAttribute("data-fav-action");
      if (act === "copy") {
        copyText(name).then(function (ok) { showToast(ok ? t("toast_copied") : t("toast_copy_fail")); });
      } else if (act === "remove") {
        var idx = findFav(name);
        if (idx >= 0) {
          state.favs.splice(idx, 1);
          saveFavs();
          showToast(t("toast_fav_removed"));
          updateFavUI();
        }
      }
    });
    $("favCopyAll").addEventListener("click", function () {
      if (!state.favs.length) { showToast(t("toast_fav_empty")); return; }
      var text = state.favs.map(function (f) { return f.name + (f.meaning ? " — " + f.meaning : ""); }).join("\n");
      copyText(text).then(function (ok) { showToast(ok ? t("toast_copied") : t("toast_copy_fail")); });
    });
    $("favClear").addEventListener("click", function () {
      if (!state.favs.length) { showToast(t("toast_fav_empty")); return; }
      state.favs = [];
      saveFavs();
      showToast(t("toast_fav_cleared"));
      updateFavUI();
    });
  }

  /* ================================================================ subscribe */
  function initSubscribe() {
    var form = $("subForm");
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var input = $("subEmail");
      var btn = $("subBtn");
      var msg = $("subMsg");
      var email = (input.value || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
        msg.textContent = t("sub_invalid");
        msg.className = "form-msg err";
        input.focus();
        return;
      }
      btn.disabled = true;
      btn.textContent = t("sub_sending");
      msg.textContent = "";
      msg.className = "form-msg";
      fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, lang: state.lang })
      })
        .then(function (res) {
          return res.json().then(function (d) { return { status: res.status, data: d }; })
            .catch(function () { return { status: res.status, data: {} }; });
        })
        .then(function (out) {
          btn.disabled = false;
          btn.textContent = t("sub_btn");
          if (out.status === 200 && out.data && out.data.ok) {
            msg.textContent = out.data.duplicate ? t("sub_dup") : t("sub_ok");
            msg.className = "form-msg ok";
            input.value = "";
          } else {
            msg.textContent = out.data && out.data.error === "invalid_email" ? t("sub_invalid") : t("sub_err");
            msg.className = "form-msg err";
          }
        })
        .catch(function () {
          btn.disabled = false;
          btn.textContent = t("sub_btn");
          msg.textContent = t("sub_err");
          msg.className = "form-msg err";
        });
    });
  }

  /* ================================================================ sponsor modal */
  function initSponsor() {
    var overlay = $("sponsorOverlay");
    function open() {
      overlay.hidden = false;
      $("spMsg").textContent = "";
      $("spMsg").className = "form-msg";
      updateMailto();
      $("spCompany").focus();
    }
    function close() { overlay.hidden = true; }
    function updateMailto() {
      var company = $("spCompany").value || "";
      var message = $("spMessage").value || "";
      var subject = "[NameCraft] 스폰서·광고 문의" + (company ? " - " + company : "");
      var body = "회사·브랜드: " + company + "\n회신 이메일: " + ($("spEmail").value || "") + "\n\n" + message;
      $("spMailto").href = "mailto:" + SPONSOR_EMAIL + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
    }
    $("sponsorOpen").addEventListener("click", open);
    $("sponsorOpen2").addEventListener("click", open);
    $("sponsorClose").addEventListener("click", close);
    overlay.addEventListener("click", function (ev) { if (ev.target === overlay) close(); });
    ["spCompany", "spEmail", "spMessage"].forEach(function (id) {
      $(id).addEventListener("input", updateMailto);
    });
    $("spForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var msg = $("spMsg");
      var btn = $("spSubmit");
      var company = ($("spCompany").value || "").trim();
      var email = ($("spEmail").value || "").trim().toLowerCase();
      var area = $("spArea").value;
      var message = ($("spMessage").value || "").trim();
      if (!company || !email || message.length < 2) {
        msg.textContent = t("sp_required");
        msg.className = "form-msg err";
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        msg.textContent = t("sp_email_invalid");
        msg.className = "form-msg err";
        return;
      }
      btn.disabled = true;
      btn.textContent = t("sp_sending");
      msg.textContent = "";
      msg.className = "form-msg";
      fetch("/api/sponsor-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: company, email: email, area: area, message: message, lang: state.lang })
      })
        .then(function (res) {
          return res.json().then(function (d) { return { status: res.status, data: d }; })
            .catch(function () { return { status: res.status, data: {} }; });
        })
        .then(function (out) {
          btn.disabled = false;
          btn.textContent = t("sp_submit");
          if (out.status === 200 && out.data && out.data.ok) {
            msg.textContent = t("sp_ok");
            msg.className = "form-msg ok";
            $("spForm").reset();
            updateMailto();
          } else {
            msg.textContent = t("sp_err");
            msg.className = "form-msg err";
          }
        })
        .catch(function () {
          btn.disabled = false;
          btn.textContent = t("sp_submit");
          msg.textContent = t("sp_err");
          msg.className = "form-msg err";
        });
    });
  }

  /* ================================================================ PWA */
  var deferredPrompt = null;
  function pwaHide() {
    $("pwaBanner").hidden = true;
    document.body.classList.remove("pwa-visible");
  }
  function updatePwaText() {
    if (!$("pwaBanner").hidden && state.pwaMode) {
      $("pwaAction").textContent = t(state.pwaMode === "ios" ? "pwa_ios" : "pwa_install");
    }
  }
  function initPwa() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js").catch(function () {});
      });
    }
    var banner = $("pwaBanner");
    var action = $("pwaAction");
    var closeBtn = $("pwaClose");
    var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    function dismissed() {
      try { return localStorage.getItem(STORE.pwa) === "1"; } catch (_) { return false; }
    }
    function showBanner(mode) {
      if (dismissed() || standalone) return;
      state.pwaMode = mode;
      if (mode === "ios") {
        action.textContent = t("pwa_ios");
        action.onclick = function () {
          showToast(t("pwa_ios_toast"));
          pwaHide();
        };
      } else {
        action.textContent = t("pwa_install");
        action.onclick = function () {
          if (!deferredPrompt) { pwaHide(); return; }
          deferredPrompt.prompt();
          deferredPrompt.userChoice.then(function () { deferredPrompt = null; pwaHide(); }).catch(function () {});
        };
      }
      banner.hidden = false;
      document.body.classList.add("pwa-visible");
    }
    closeBtn.addEventListener("click", function () {
      pwaHide();
      try { localStorage.setItem(STORE.pwa, "1"); } catch (_) {}
    });
    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      if (isIos) return;
      deferredPrompt = e;
      setTimeout(function () { showBanner("prompt"); }, 1500);
    });
    if (isIos) setTimeout(function () { showBanner("ios"); }, 1800);
  }

  /* ================================================================ init */
  function init() {
    var params = new URLSearchParams(window.location.search);
    var savedLang = null;
    try { savedLang = localStorage.getItem(STORE.lang); } catch (_) {}
    var navLang = (navigator.language || "ko").toLowerCase();
    var detected = navLang.indexOf("en") === 0 ? "en" : "ko";
    var urlLang = params.get("lang");
    state.lang = (urlLang === "en" || urlLang === "ko") ? urlLang : (savedLang === "en" || savedLang === "ko" ? savedLang : detected);
    I18N.setLang(state.lang);

    var savedTheme = null;
    try { savedTheme = localStorage.getItem(STORE.theme); } catch (_) {}
    state.theme = savedTheme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);

    loadForm();
    loadFavs();
    syncFormUI();
    updateThemeUI();

    // studio events
    $("catGroup").addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest(".cat-btn") : null;
      if (!b) return;
      state.category = b.getAttribute("data-cat");
      syncFormUI();
      saveForm();
    });
    $("styleGroup").addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest(".chip-btn") : null;
      if (!b) return;
      var s = b.getAttribute("data-style");
      var i = state.styles.indexOf(s);
      if (i >= 0) state.styles.splice(i, 1); else state.styles.push(s);
      syncFormUI();
      saveForm();
    });
    $("lenGroup").addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest("button[data-len]") : null;
      if (!b) return;
      state.length = b.getAttribute("data-len");
      syncFormUI();
      saveForm();
    });
    $("langGroup").addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest("button[data-langmode]") : null;
      if (!b) return;
      state.langMode = b.getAttribute("data-langmode");
      syncFormUI();
      saveForm();
    });
    $("kwInput").addEventListener("input", function () { state.keywords = this.value; });
    $("exInput").addEventListener("input", function () { state.exclude = this.value; });
    $("studioForm").addEventListener("submit", function (ev) { ev.preventDefault(); generate(); });
    $("resetBtn").addEventListener("click", resetForm);

    // examples
    document.querySelectorAll(".example-chip").forEach(function (b) {
      b.addEventListener("click", function () {
        var ex = EXAMPLES[b.getAttribute("data-ex")];
        if (!ex) return;
        state.category = ex.category;
        state.styles = ex.styles.slice();
        state.length = ex.length;
        state.langMode = ex.lang;
        state.keywords = ex.keywords || "";
        state.exclude = ex.exclude || "";
        syncFormUI();
        saveForm();
        generate();
      });
    });

    // language & theme
    document.querySelectorAll(".lang-switch button").forEach(function (b) {
      b.addEventListener("click", function () { setLang(b.getAttribute("data-lang")); });
    });
    $("themeToggle").addEventListener("click", function () { setTheme(state.theme === "dark" ? "light" : "dark"); });
    $("brandHome").addEventListener("click", function () { window.scrollTo({ top: 0, behavior: "smooth" }); });

    initResultActions();
    initFavModal();
    initSubscribe();
    initSponsor();
    initPwa();

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        if (!$("favOverlay").hidden) closeFavModal();
        if (!$("sponsorOverlay").hidden) $("sponsorOverlay").hidden = true;
      }
    });

    applyLangUI();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
