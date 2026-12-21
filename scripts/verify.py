#!/usr/bin/env python3
"""NameCraft full verification with Playwright against the live deployment.

Usage:
  LD_LIBRARY_PATH=/workspace/deps/root/usr/lib/x86_64-linux-gnu:/workspace/.libs/pw/usr/lib/x86_64-linux-gnu:/workspace/.libs/pw/usr/lib/x86_64-linux-gnu \
  CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" python3 scripts/verify.py --base https://yjun-namecraft.pages.dev/

Desktop: 1280x800, Mobile: 390x844 (iPhone UA). Saves screenshots to shots/, writes shots/results.json.
Deletes every KV key created by the tests (sub:<email>, sponsor:<id>) through the Cloudflare API.
"""
import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SHOTS = ROOT / "shots"
RESULTS = []
ACCOUNT_ID = "0fec19519f94f0ce7252c655bc80a3dc"
KV_NAMESPACE = "86e6199ac89a42588ce68662612d68c8"
IPHONE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
)
CREATED_KEYS = []  # KV keys created during verification, removed at the end


def check(name, ok, extra=""):
    RESULTS.append({"name": name, "ok": bool(ok), "extra": str(extra)[:600]})
    print(("PASS " if ok else "FAIL ") + name + ((" — " + str(extra)[:400]) if extra and not ok else ""))


def overflow_px(page):
    return page.evaluate("() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth")


def cf_api(method, path, body=None):
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    url = "https://api.cloudflare.com/client/v4" + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json"
    })
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {"error": str(e)}


def kv_delete(key):
    enc = urllib.parse.quote(key, safe="")
    code, body = cf_api("DELETE", f"/accounts/{ACCOUNT_ID}/storage/kv/namespaces/{KV_NAMESPACE}/values/{enc}")
    return code, body


def kv_get(key):
    enc = urllib.parse.quote(key, safe="")
    code, body = cf_api("GET", f"/accounts/{ACCOUNT_ID}/storage/kv/namespaces/{KV_NAMESPACE}/values/{enc}")
    return code, body


def attach_error_listeners(page, errors):
    page.on("console", lambda msg: errors.append("console:" + msg.type + ":" + msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda exc: errors.append("pageerror:" + str(exc)))


def wait_cards(page, minimum=8, timeout=60000):
    page.wait_for_function(
        "(n) => document.querySelectorAll('#resultsGrid .name-card').length >= n && document.getElementById('resultsLoading').hidden",
        arg=minimum, timeout=timeout,
    )
    return page.eval_on_selector_all("#resultsGrid .name-card", "els => els.length")


def grant_clipboard(ctx, base):
    try:
        origin = "/".join(base.split("/")[:3])
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=origin)
    except Exception as e:
        print("clipboard grant warning:", e)


def read_clipboard(page):
    try:
        return page.evaluate("() => navigator.clipboard.readText()")
    except Exception as e:
        return "<clipboard-error:" + str(e)[:60] + ">"


# ------------------------------------------------------------------ desktop
def desktop_flow(browser, base, stamp):
    errors = []
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ko-KR", color_scheme="dark")
    grant_clipboard(ctx, base)
    page = ctx.new_page()
    attach_error_listeners(page, errors)

    resp = page.goto(base, wait_until="networkidle")
    check("desktop: page HTTP 200", resp is not None and resp.status == 200, resp.status if resp else None)
    page.wait_for_timeout(600)

    # --- SEO / meta
    title = page.title()
    check("desktop: title contains NameCraft", "NameCraft" in title, title)
    meta = page.evaluate("""() => ({
      desc: (document.querySelector('meta[name=description]')||{}).content || '',
      canonical: (document.querySelector('link[rel=canonical]')||{}).href || '',
      ogImg: (document.querySelector('meta[property="og:image"]')||{}).content || '',
      twitter: (document.querySelector('meta[name="twitter:card"]')||{}).content || '',
      manifest: (document.querySelector('link[rel=manifest]')||{}).href || '',
      ld: !!document.querySelector('script[type="application/ld+json"]')
    })""")
    check("desktop: SEO meta complete", bool(meta["desc"]) and meta["canonical"].endswith("/") and meta["ogImg"].endswith("/og-image.png") and meta["twitter"] == "summary_large_image" and meta["manifest"].endswith("manifest.webmanifest") and meta["ld"], meta)

    # --- studio structure
    counts = page.evaluate("""() => ({
      cats: document.querySelectorAll('#catGroup .cat-btn').length,
      chips: document.querySelectorAll('#styleGroup .chip-btn').length,
      lens: document.querySelectorAll('#lenGroup button').length,
      langs: document.querySelectorAll('#langGroup button').length,
      promo: Array.from(document.querySelectorAll('.cross-promo .cross-chip')).map(a => a.getAttribute('href')),
      h1: document.querySelector('.hero-title').innerText.trim()
    })""")
    check("desktop: 6 categories / 6 styles / 3 lengths / 3 languages", counts["cats"] == 6 and counts["chips"] == 6 and counts["lens"] == 3 and counts["langs"] == 3, counts)
    check("desktop: cross-promo chips (free-ai, free-stack, SafeKit, Yjun Play, Yjun Lab)", len(counts["promo"]) == 5 and any("yjun-free-ai" in u for u in counts["promo"]) and any("safekit" in u for u in counts["promo"]) and any("yjun-play" in u for u in counts["promo"]) and any("youtube" in u for u in counts["promo"]), counts["promo"])

    page.screenshot(path=str(SHOTS / "desktop-1280x800.png"))
    check("desktop: no horizontal overflow (initial)", overflow_px(page) <= 0, overflow_px(page))

    # --- theme toggle
    before_theme = page.evaluate("() => document.documentElement.getAttribute('data-theme')")
    page.click("#themeToggle")
    page.wait_for_timeout(250)
    after_theme = page.evaluate("() => document.documentElement.getAttribute('data-theme')")
    page.screenshot(path=str(SHOTS / "desktop-light-1280x800.png"))
    page.click("#themeToggle")
    page.wait_for_timeout(200)
    back_theme = page.evaluate("() => document.documentElement.getAttribute('data-theme')")
    check("desktop: dark/light theme toggle works", before_theme != after_theme and before_theme == back_theme, (before_theme, after_theme, back_theme))

    # --- language toggle KO/EN
    page.click(".lang-switch button[data-lang='en']")
    page.wait_for_timeout(200)
    en_h1 = page.inner_text(".hero-title")
    en_lang = page.evaluate("() => document.documentElement.lang")
    check("desktop: EN switch translates UI", en_lang == "en" and "style" in en_h1.lower(), (en_lang, en_h1[:80]))
    page.click(".lang-switch button[data-lang='ko']")
    page.wait_for_timeout(200)
    ko_h1 = page.inner_text(".hero-title")
    check("desktop: KO switch restores Korean", page.evaluate("() => document.documentElement.lang") == "ko" and "이름" in ko_h1, ko_h1[:80])

    # --- fill studio form through real UI controls
    page.click("#catGroup .cat-btn[data-cat='game']")
    page.click("#styleGroup .chip-btn[data-style='short-en']")
    page.click("#styleGroup .chip-btn[data-style='meme-1020']")
    page.click("#lenGroup button[data-len='short']")
    page.click("#langGroup button[data-langmode='ko']")
    page.fill("#kwInput", "뇌절")
    page.fill("#exInput", "테스트")
    state_check = page.evaluate("""() => ({
      cat: document.querySelector('#catGroup .cat-btn[aria-checked="true"]').getAttribute('data-cat'),
      styles: Array.from(document.querySelectorAll('#styleGroup .chip-btn[aria-pressed="true"]')).map(b => b.getAttribute('data-style')),
      len: document.querySelector('#lenGroup button[aria-pressed="true"]').getAttribute('data-len'),
      lang: document.querySelector('#langGroup button[aria-pressed="true"]').getAttribute('data-langmode')
    })""")
    check("desktop: form controls reflect selections", state_check["cat"] == "game" and set(state_check["styles"]) == {"short-en", "meme-1020"} and state_check["len"] == "short" and state_check["lang"] == "ko", state_check)

    # --- real generate request
    t0 = time.time()
    with page.expect_response(lambda r: "/api/generate" in r.url and r.request.method == "POST", timeout=70000) as ri:
        page.click("#genBtn")
    gresp = ri.value
    gdata = gresp.json()
    ncards = wait_cards(page, 8, timeout=30000)
    gen_ms = page.evaluate("() => 0")
    check("desktop: POST /api/generate returns 200", gresp.status == 200 and gdata.get("ok") is True, (gresp.status, str(gdata)[:200]))
    check("desktop: API returned 8-10 names", 8 <= len(gdata.get("names", [])) <= 10, len(gdata.get("names", [])))
    check("desktop: 8+ result cards rendered", ncards >= 8, ncards)
    page.wait_for_timeout(500)

    cards = page.eval_on_selector_all("#resultsGrid .name-card", """els => els.map(c => ({
      name: c.querySelector('.card-name').innerText.trim(),
      meaning: c.querySelector('.card-meaning').innerText.trim(),
      tags: Array.from(c.querySelectorAll('.tag')).map(t => t.innerText.trim()),
      links: Array.from(c.querySelectorAll('.check-link')).map(a => a.href),
      favBtn: c.querySelector('.fav-btn').innerText.trim(),
      copyBtn: c.querySelector('.copy-btn').innerText.trim()
    }))""")
    check("desktop: every card has name + meaning + tags", all(c["name"] and c["meaning"] and len(c["tags"]) >= 1 for c in cards), [c for c in cards if not (c["name"] and c["meaning"] and c["tags"])][:2])
    check("desktop: every card has YouTube / GitHub / .com check links", all(len(c["links"]) == 3 and any("youtube.com" in u for u in c["links"]) and any("github.com" in u for u in c["links"]) and any((".com" in u) for u in c["links"]) for c in cards), cards[0]["links"] if cards else "")
    names = [c["name"] for c in cards]
    check("desktop: names unique", len(set(n.lower() for n in names)) == len(names), names)
    check("desktop: excluded word '테스트' not found in any name/meaning", all("테스트" not in (c["name"] + c["meaning"]) for c in cards), [c["name"] for c in cards if "테스트" in (c["name"] + c["meaning"])])
    bad_words = ["병신", "븅", "시발", "씨발", "좆", "지랄", "새끼", "엠창"]
    check("desktop: no profanity/slurs in generated names", all(not any(b in c["name"] for b in bad_words) for c in cards), names)
    check("desktop: Korean-only language request respected", all(not any('a' <= ch.lower() <= 'z' for ch in c["name"]) for c in cards), [c["name"] for c in cards if any('a' <= ch.lower() <= 'z' for ch in c["name"])])
    engine_text = page.inner_text("#engineBadge") if page.is_visible("#engineBadge") else ""
    check("desktop: engine badge visible and describes generator", bool(engine_text.strip()), engine_text)
    meta_text = page.inner_text("#resultMeta")
    check("desktop: result meta shows category", "게임" in meta_text, meta_text)
    check("desktop: API names match rendered cards", [n for n in gdata.get("names", [])] and all(any(g["name"] == c["name"] for c in cards) for g in gdata["names"]), names)
    print("  generation: engine=%s provider=%s ms=%s names=%s" % (gdata.get("engine"), gdata.get("provider"), gdata.get("ms"), names))
    print("  generation wall time: %.2fs" % (time.time() - t0))

    page.screenshot(path=str(SHOTS / "desktop-results-1280x800.png"), full_page=False)
    page.screenshot(path=str(SHOTS / "desktop-results-full-1280x800.png"), full_page=True)
    check("desktop: no horizontal overflow (results)", overflow_px(page) <= 0, overflow_px(page))

    # --- copy one name
    first_name = cards[0]["name"]
    page.click("#resultsGrid .name-card:first-child .copy-btn")
    page.wait_for_timeout(350)
    clip1 = read_clipboard(page)
    btn_text = page.inner_text("#resultsGrid .name-card:first-child .copy-btn")
    check("desktop: one-click copy puts name in clipboard", clip1.strip() == first_name, (clip1, first_name))
    check("desktop: copy button shows '복사됨' feedback", "복사됨" in btn_text, btn_text)
    check("desktop: toast appears after copy", page.is_visible("#toast") and "복사" in page.inner_text("#toast"), page.inner_text("#toast"))

    # --- copy all + share text
    page.click("#copyAllBtn")
    page.wait_for_timeout(300)
    clip_all = read_clipboard(page)
    check("desktop: copy-all copies every name line", len([l for l in clip_all.strip().split("\n") if l.strip()]) == len(cards), clip_all[:120])
    page.click("#shareCopyBtn")
    page.wait_for_timeout(300)
    clip_share = read_clipboard(page)
    check("desktop: share text includes names + site link", "NameCraft" in clip_share and "https://yjun-namecraft.pages.dev/" in clip_share and first_name in clip_share, clip_share[:160])

    # --- favorites
    page.click("#resultsGrid .name-card:first-child .fav-btn")
    page.wait_for_timeout(250)
    fav_state = page.evaluate("""() => ({
      pressed: document.querySelector('#resultsGrid .name-card:first-child .fav-btn').getAttribute('aria-pressed'),
      count: document.getElementById('favCount').innerText,
      stored: JSON.parse(localStorage.getItem('nc_favs') || '[]'),
      cardFav: document.querySelector('#resultsGrid .name-card:first-child').classList.contains('is-fav')
    })""")
    check("desktop: favorite saves to localStorage + count", fav_state["pressed"] == "true" and fav_state["count"] == "1" and len(fav_state["stored"]) == 1 and fav_state["stored"][0]["name"] == first_name and fav_state["cardFav"], fav_state)

    page.reload(wait_until="networkidle")
    page.wait_for_timeout(500)
    persisted = page.evaluate("() => ({ count: document.getElementById('favCount').innerText, stored: JSON.parse(localStorage.getItem('nc_favs') || '[]') })")
    check("desktop: favorites persist across reload", persisted["count"] == "1" and persisted["stored"][0]["name"] == first_name, persisted)

    page.click("#favOpen")
    page.wait_for_timeout(250)
    fav_modal = page.evaluate("""() => ({
      visible: !document.getElementById('favOverlay').hidden,
      items: Array.from(document.querySelectorAll('#favList .fav-item .fav-item-name')).map(n => n.innerText.trim())
    })""")
    check("desktop: favorites modal lists saved name", fav_modal["visible"] and fav_modal["items"] == [first_name], fav_modal)
    page.screenshot(path=str(SHOTS / "desktop-favorites-1280x800.png"))
    page.click("#favList .fav-item button[data-fav-action='copy']")
    page.wait_for_timeout(300)
    check("desktop: favorite copy works", read_clipboard(page).strip() == first_name, read_clipboard(page))
    page.click("#favList .fav-item button[data-fav-action='remove']")
    page.wait_for_timeout(250)
    check("desktop: favorite remove empties list + count", page.evaluate("() => document.getElementById('favCount').innerText === '0' && document.querySelectorAll('#favList .fav-item').length === 0 && document.getElementById('favList').innerText.length > 0"), True)
    page.click("#favClose")
    page.wait_for_timeout(200)
    check("desktop: favorites modal closes", page.evaluate("() => document.getElementById('favOverlay').hidden"), True)

    # --- example chip triggers generation again
    page.click(".example-chip[data-ex='ex2']")
    with page.expect_response(lambda r: "/api/generate" in r.url and r.request.method == "POST", timeout=70000) as ri2:
        pass
    ex_data = ri2.value.json()
    wait_cards(page, 8, timeout=30000)
    ex_state = page.evaluate("""() => ({
      cat: document.querySelector('#catGroup .cat-btn[aria-checked="true"]').getAttribute('data-cat'),
      kw: document.getElementById('kwInput').value
    })""")
    check("desktop: example chip fills form and generates Korean emotional names", ex_state["cat"] == "youtube" and ex_state["kw"] == "새벽 감성" and ex_data.get("ok") is True and len(ex_data.get("names", [])) >= 8, (ex_state, ex_data.get("engine")))
    check("desktop: re-roll label updates after generation", "다시 뽑기" in page.inner_text("#genBtnText"), page.inner_text("#genBtnText"))

    # --- subscribe (KV write, deleted later)
    sub_email = f"namecraft.qa+{stamp}@example.com"
    page.fill("#subEmail", "not-an-email")
    page.click("#subBtn")
    page.wait_for_timeout(200)
    check("desktop: subscribe rejects invalid email", "err" in page.get_attribute("#subMsg", "class"), page.inner_text("#subMsg"))
    page.fill("#subEmail", sub_email)
    with page.expect_response(lambda r: "/api/subscribe" in r.url, timeout=20000) as sri:
        page.click("#subBtn")
    sdata = sri.value.json()
    if sri.value.status == 200 and sdata.get("ok"):
        CREATED_KEYS.append("sub:" + sub_email)
    page.wait_for_timeout(350)
    check("desktop: subscribe succeeds + message", sri.value.status == 200 and sdata.get("ok") is True and "ok" in page.get_attribute("#subMsg", "class"), (sri.value.status, sdata))
    page.fill("#subEmail", sub_email)
    with page.expect_response(lambda r: "/api/subscribe" in r.url, timeout=20000) as sri2:
        page.click("#subBtn")
    sdata2 = sri2.value.json()
    page.wait_for_timeout(350)
    check("desktop: duplicate subscribe deduped", sdata2.get("ok") is True and sdata2.get("duplicate") is True, sdata2)
    check("desktop: subscribe shows ok message in UI", "구독" in page.inner_text("#subMsg") and "ok" in page.get_attribute("#subMsg", "class"), page.inner_text("#subMsg"))

    # --- sponsor modal (KV write, deleted later)
    page.click("#sponsorOpen")
    page.wait_for_timeout(250)
    check("desktop: sponsor modal opens", page.is_visible("#sponsorOverlay") and page.is_visible("#spTitle"), page.inner_text("#spTitle"))
    page.fill("#spCompany", "NameCraft QA")
    page.fill("#spEmail", sub_email)
    page.select_option("#spArea", "slot")
    page.fill("#spMessage", "자동 검증 테스트 문의입니다. 삭제해도 됩니다.")
    with page.expect_response(lambda r: "/api/sponsor-inquiry" in r.url, timeout=20000) as pri:
        page.click("#spSubmit")
    pdata = pri.value.json()
    if pri.value.status == 200 and pdata.get("ok") and pdata.get("id"):
        CREATED_KEYS.append("sponsor:" + pdata["id"])
    page.wait_for_timeout(350)
    check("desktop: sponsor inquiry submits + UI ok", pri.value.status == 200 and pdata.get("ok") is True and "ok" in page.get_attribute("#spMsg", "class") and pdata.get("mailto") == "buriburiyejun@gmail.com", (pri.value.status, pdata, page.inner_text("#spMsg")))
    check("desktop: sponsor form resets after submit", page.input_value("#spCompany") == "", page.input_value("#spCompany"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    check("desktop: Escape closes sponsor modal", page.evaluate("() => document.getElementById('sponsorOverlay').hidden"), True)

    # --- footer / sponsor banner / robots / sitemap
    foot = page.evaluate("""() => ({
      banner: !!document.querySelector('.sponsor-banner'),
      sponsorBtn: document.getElementById('sponsorOpen2').innerText.trim(),
      footNote: document.querySelector('.foot-note').innerText.trim()
    })""")
    check("desktop: sponsor banner + footer links present", foot["banner"] and "스폰서" in foot["sponsorBtn"] and "buriburiyejun@gmail.com" in foot["footNote"], foot)
    for path in ("robots.txt", "sitemap.xml"):
        r = ctx.request.get(base.rstrip("/") + "/" + path)
        body = r.text()
        check(f"desktop: {path} HTTP 200 + content", r.status == 200 and ("Sitemap" in body if path == "robots.txt" else "yjun-namecraft.pages.dev" in body), (r.status, body[:80]))

    check("desktop: console errors == 0", len([e for e in errors if e.startswith("console:error")]) == 0, errors)
    check("desktop: page errors == 0", len([e for e in errors if e.startswith("pageerror")]) == 0, errors)
    ctx.close()
    return errors


# ------------------------------------------------------------------ mobile
def mobile_flow(browser, base, stamp):
    errors = []
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
        locale="ko-KR", user_agent=IPHONE_UA, color_scheme="dark",
    )
    grant_clipboard(ctx, base)
    page = ctx.new_page()
    attach_error_listeners(page, errors)

    resp = page.goto(base, wait_until="networkidle")
    check("mobile: page HTTP 200", resp is not None and resp.status == 200, resp.status if resp else None)
    page.wait_for_timeout(700)
    check("mobile: no horizontal overflow (initial)", overflow_px(page) <= 0, overflow_px(page))
    page.screenshot(path=str(SHOTS / "mobile-390x844.png"))

    # --- PWA banner (iOS) shows, sits below overlay z-index, and does not cover footer
    page.wait_for_selector("#pwaBanner:not([hidden])", timeout=6000)
    pwa = page.evaluate("""() => {
      const b = document.getElementById('pwaBanner');
      const overlay = document.getElementById('favOverlay');
      const r = b.getBoundingClientRect();
      return {
        z: parseInt(getComputedStyle(b).zIndex, 10),
        overlayZ: parseInt(getComputedStyle(overlay).zIndex, 10),
        bodyClass: document.body.classList.contains('pwa-visible'),
        rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
        vw: window.innerWidth, vh: window.innerHeight,
        btn: document.getElementById('pwaAction').innerText.trim()
      };
    }""")
    check("mobile: iOS PWA banner visible with install hint", "홈 화면" in pwa["btn"] and pwa["rect"]["left"] >= 0 and pwa["rect"]["right"] <= pwa["vw"] + 0.5 and pwa["rect"]["bottom"] <= pwa["vh"] + 0.5, pwa)
    check("mobile: PWA banner z-index below overlays (no overlap bug)", pwa["z"] < pwa["overlayZ"] and pwa["bodyClass"], pwa)

    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(400)
    cover = page.evaluate("""() => {
      const b = document.getElementById('pwaBanner').getBoundingClientRect();
      const note = document.querySelector('.foot-note').getBoundingClientRect();
      return { bannerTop: b.top, noteBottom: note.bottom, pad: getComputedStyle(document.body).paddingBottom, ok: note.bottom <= b.top + 1 };
    }""")
    check("mobile: footer note is not covered by PWA banner (body padding)", cover["ok"] and cover["pad"] != "0px", cover)
    page.screenshot(path=str(SHOTS / "mobile-footer-pwa-390x844.png"))

    page.click("#pwaClose")
    page.wait_for_timeout(200)
    check("mobile: PWA banner dismisses + stores preference", page.evaluate("() => document.getElementById('pwaBanner').hidden && !document.body.classList.contains('pwa-visible') && localStorage.getItem('nc_pwa_dismissed') === '1'"), True)

    # --- generate via example chip (cat photo app)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)
    with page.expect_response(lambda r: "/api/generate" in r.url and r.request.method == "POST", timeout=70000) as ri:
        page.click(".example-chip[data-ex='ex1']")
    mdata = ri.value.json()
    ncards = wait_cards(page, 8, timeout=30000)
    page.wait_for_timeout(500)
    check("mobile: example generates 8+ cards", mdata.get("ok") is True and ncards >= 8 and 8 <= len(mdata.get("names", [])) <= 10, (ncards, mdata.get("engine")))
    check("mobile: no horizontal overflow (results)", overflow_px(page) <= 0, overflow_px(page))
    cards_fit = page.evaluate("""() => Array.from(document.querySelectorAll('#resultsGrid .name-card')).every(c => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5; })""")
    check("mobile: every result card fits viewport width", cards_fit, True)
    page.evaluate("() => document.getElementById('resultsSection').scrollIntoView({block:'start'})")
    page.wait_for_timeout(400)
    page.screenshot(path=str(SHOTS / "mobile-results-390x844.png"))
    page.screenshot(path=str(SHOTS / "mobile-results-full-390x844.png"), full_page=True)

    # --- favorite + copy on mobile
    mname = page.inner_text("#resultsGrid .name-card:first-child .card-name").strip()
    page.tap("#resultsGrid .name-card:first-child .fav-btn")
    page.wait_for_timeout(300)
    check("mobile: tap favorite saves + updates count", page.evaluate("() => document.getElementById('favCount').innerText") == "1" and page.evaluate("() => JSON.parse(localStorage.getItem('nc_favs')||'[]')[0]?.name") == mname, mname)
    page.tap("#resultsGrid .name-card:first-child .copy-btn")
    page.wait_for_timeout(350)
    check("mobile: tap copy copies the name", read_clipboard(page).strip() == mname, (read_clipboard(page), mname))
    page.tap("#favOpen")
    page.wait_for_timeout(300)
    check("mobile: favorites modal opens + fits viewport", page.evaluate("""() => { const o = document.getElementById('favOverlay'); const c = o.querySelector('.modal-card').getBoundingClientRect(); return !o.hidden && c.left >= 0 && c.right <= window.innerWidth + 0.5; }"""), True)
    page.screenshot(path=str(SHOTS / "mobile-favorites-390x844.png"))
    page.tap("#favClear")
    page.wait_for_timeout(250)
    page.tap("#favClose")
    page.wait_for_timeout(200)
    check("mobile: clear favorites empties count", page.evaluate("() => document.getElementById('favCount').innerText === '0'"), True)

    # --- mobile language + theme toggle do not overflow
    page.tap(".lang-switch button[data-lang='en']")
    page.wait_for_timeout(250)
    check("mobile: EN switch works without overflow", page.evaluate("() => document.documentElement.lang") == "en" and overflow_px(page) <= 0, overflow_px(page))
    page.tap(".lang-switch button[data-lang='ko']")
    page.wait_for_timeout(200)

    check("mobile: console errors == 0", len([e for e in errors if e.startswith("console:error")]) == 0, errors)
    check("mobile: page errors == 0", len([e for e in errors if e.startswith("pageerror")]) == 0, errors)
    ctx.close()
    return errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="https://yjun-namecraft.pages.dev/")
    ap.add_argument("--skip-cleanup", action="store_true")
    args = ap.parse_args()
    base = args.base if args.base.endswith("/") else args.base + "/"
    SHOTS.mkdir(parents=True, exist_ok=True)
    stamp = str(int(time.time()))

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox"])
        try:
            desktop_flow(browser, base, stamp)
            mobile_flow(browser, base, stamp)
        finally:
            browser.close()

    # --- cleanup KV test keys and confirm
    cleanup_note = []
    if not args.skip_cleanup:
        for key in CREATED_KEYS:
            code, body = kv_delete(key)
            cleanup_note.append({"key": key, "delete_status": code, "success": body.get("success") if isinstance(body, dict) else None})
        left = []
        for key in CREATED_KEYS:
            code, _ = kv_get(key)
            if code != 404:
                left.append({"key": key, "status": code})
        check("KV cleanup: all test keys deleted (sub + sponsor)", len(CREATED_KEYS) >= 2 and all(c.get("success") for c in cleanup_note) and not left, {"cleanup": cleanup_note, "left": left})
    else:
        check("KV cleanup skipped by flag", False, CREATED_KEYS)

    passed = len([r for r in RESULTS if r["ok"]])
    failed = [r for r in RESULTS if not r["ok"]]
    print("\n===== %d passed, %d failed (of %d) =====" % (passed, len(failed), len(RESULTS)))
    for f in failed:
        print("FAILED:", f["name"], "—", f["extra"])
    (SHOTS / "results.json").write_text(json.dumps({
        "base": base, "when": time.strftime("%Y-%m-%d %H:%M:%S"), "passed": passed, "failed": len(failed),
        "cleanup": cleanup_note, "results": RESULTS
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    sys.exit(0 if not failed else 1)


if __name__ == "__main__":
    main()
