#!/usr/bin/env python3
"""NameCraft partial login gate verification (Playwright) against a live deployment or local preview.

Usage:
  LD_LIBRARY_PATH=/workspace/deps/root/usr/lib/x86_64-linux-gnu:/workspace/.libs/pw/usr/lib/x86_64-linux-gnu \
  CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" python3 scripts/verify_auth.py --base https://yjun-namecraft.pages.dev/

Flow (desktop 1280x800, mobile 390x844):
  guest 2x generate OK → 3rd click opens login modal → favorite / .txt download / favorites open gates → copy allowed
  → signup (desktop) / login (mobile) with one test account → unlimited generate, favorite, .txt download work
  → logout → console errors 0, horizontal overflow 0.
Deletes every KV key created by this run (trial:* between viewports, then user:<test> + trial:*) via the Cloudflare API.
"""
import argparse
import json
import os
import sys
import time
import traceback
import urllib.error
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
PASSWORD = "Qa-gate-2026!"


def check(name, ok, extra=""):
    RESULTS.append({"name": name, "ok": bool(ok), "extra": str(extra)[:900]})
    print(("PASS " if ok else "FAIL ") + name + ((" — " + str(extra)[:400]) if extra and not ok else ""))


def cf_api(method, path, body=None):
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    url = "https://api.cloudflare.com/client/v4" + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json",
        "User-Agent": "NameCraft-QA/1.0"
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


def kv_list(prefix=""):
    keys = []
    cursor = ""
    while True:
        q = f"?limit=1000&prefix={urllib.parse.quote(prefix)}"
        if cursor:
            q += "&cursor=" + urllib.parse.quote(cursor)
        code, body = cf_api("GET", f"/accounts/{ACCOUNT_ID}/storage/kv/namespaces/{KV_NAMESPACE}/keys{q}")
        if code != 200 or not isinstance(body, dict) or not body.get("success"):
            return None, f"list failed {code} {str(body)[:200]}"
        keys += [k["name"] for k in body.get("result") or []]
        cursor = (body.get("result_info") or {}).get("cursor") or ""
        if not cursor:
            break
    return keys, None


def kv_delete(key):
    enc = urllib.parse.quote(key, safe="")
    return cf_api("DELETE", f"/accounts/{ACCOUNT_ID}/storage/kv/namespaces/{KV_NAMESPACE}/values/{enc}")


def cleanup_created(before, only_prefix=None):
    now, err = kv_list("")
    if err:
        return [], err
    created = [k for k in now if k not in set(before) and (only_prefix is None or k.startswith(only_prefix))]
    out = []
    for k in created:
        code, body = kv_delete(k)
        out.append({"key": k, "status": code, "ok": bool(isinstance(body, dict) and body.get("success"))})
    return out, None


def local_reset(base, kind):
    """Local preview server only: reset in-memory KV (kind = 'trial' | 'all')."""
    path = "/__reset-all" if kind == "all" else "/__reset-trial"
    try:
        req = urllib.request.Request(base.rstrip("/") + path, data=b"{}", method="POST", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return [{"key": path, "status": r.status, "ok": True}], None
    except Exception as e:
        return [], str(e)


def overflow_px(page):
    return page.evaluate("() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth")


def attach_listeners(page, errors):
    def on_console(msg):
        if msg.type == "error":
            errors.append("console: " + msg.text[:300])
    def on_pageerror(exc):
        errors.append("pageerror: " + str(exc)[:300])
    page.on("console", on_console)
    page.on("pageerror", on_pageerror)


def wait_names(page, minimum=8, timeout=90000):
    page.wait_for_function("(n) => document.querySelectorAll('#resultsGrid .name-card').length >= n", arg=minimum, timeout=timeout)
    page.wait_for_selector("#resultsLoading", state="hidden", timeout=timeout)


def wait_trial_badge(page, text_part, timeout=20000):
    page.wait_for_function(
        "(s) => { const b = document.getElementById('trialBadge'); return b && !b.hidden && b.textContent.includes(s); }",
        arg=text_part, timeout=timeout)


def modal_open(page):
    return page.evaluate("() => { const o = document.getElementById('authOverlay'); return !!o && !o.hidden; }")


def wait_modal(page, timeout=15000):
    page.wait_for_function("() => { const o = document.getElementById('authOverlay'); return !!o && !o.hidden; }", timeout=timeout)


def wait_modal_closed(page, timeout=15000):
    page.wait_for_function("() => { const o = document.getElementById('authOverlay'); return !o || o.hidden; }", timeout=timeout)


def modal_texts(page):
    return page.evaluate("() => ({ title: document.getElementById('authTitle').textContent, sub: document.getElementById('authSub').textContent, submit: document.getElementById('authSubmit').textContent })")


def click_gen_example(page):
    with page.expect_response(lambda r: r.url.endswith("/api/generate") and r.request.method == "POST", timeout=90000) as ri:
        page.click('.example-chip[data-ex="ex1"]')
    return ri.value


def click_gen_button(page):
    with page.expect_response(lambda r: r.url.endswith("/api/generate") and r.request.method == "POST", timeout=90000) as ri:
        page.click("#genBtn")
    return ri.value


def run_flow(browser, base, stamp, viewport, is_mobile, email, shots_tag):
    label = "mobile" if is_mobile else "desktop"
    errors = []
    ctx_args = dict(viewport=viewport, locale="ko-KR")
    if is_mobile:
        ctx_args["user_agent"] = IPHONE_UA
        ctx_args["is_mobile"] = True
        ctx_args["has_touch"] = True
    context = browser.new_context(**ctx_args)
    origin = base.rstrip("/")
    try:
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=origin)
    except Exception:
        pass
    page = context.new_page()
    attach_listeners(page, errors)

    page.goto(base, wait_until="domcontentloaded", timeout=45000)
    page.wait_for_selector("#trialBadge", timeout=20000)
    page.wait_for_timeout(1200)

    # ---------- guest start state
    wait_trial_badge(page, "2/2")
    check(f"{label}: guest trial badge shows 체험 2/2 남음", "2/2" in page.inner_text("#trialBadge"), page.inner_text("#trialBadge"))
    check(f"{label}: header login button visible for guest", page.is_visible("#authOpenBtn"))
    check(f"{label}: header user chip hidden for guest", not page.is_visible("#userChip"))

    # ---------- guest generation 1 (example chip)
    r1 = click_gen_example(page)
    wait_names(page)
    check(f"{label}: guest generate #1 → 200 + names", r1.status == 200 and len(page.query_selector_all("#resultsGrid .name-card")) >= 8, f"status={r1.status}")
    wait_trial_badge(page, "1/2")
    check(f"{label}: badge after #1 = 체험 1/2 남음", "1/2" in page.inner_text("#trialBadge"), page.inner_text("#trialBadge"))

    # ---------- guest generation 2
    r2 = click_gen_button(page)
    wait_names(page)
    check(f"{label}: guest generate #2 → 200", r2.status == 200, f"status={r2.status}")
    wait_trial_badge(page, "0/2")
    badge_txt = page.inner_text("#trialBadge")
    check(f"{label}: badge after #2 = 체험 0/2 남음", "0/2" in badge_txt, badge_txt)
    check(f"{label}: badge marked empty", page.evaluate("() => document.getElementById('trialBadge').classList.contains('is-empty')"))

    # ---------- guest generation 3 → login modal (client pre-gate, no request)
    req_seen = []
    handler = lambda req: req_seen.append(req.url)
    page.on("request", handler)
    page.click("#genBtn")
    wait_modal(page)
    page.remove_listener("request", handler)
    check(f"{label}: 3rd generate click opens login modal", modal_open(page))
    check(f"{label}: 3rd generate makes no API call (gated client-side)", len([u for u in req_seen if "/api/generate" in u and "/api/generate-hook" not in u]) == 0, req_seen)
    mt = modal_texts(page)
    check(f"{label}: modal title is 로그인", "로그인" in mt["title"], mt["title"])
    check(f"{label}: modal one-line notice includes 영구 저장 & 무제한", "영구 저장" in mt["sub"] and "무제한" in mt["sub"], mt["sub"])
    check(f"{label}: modal has email + password inputs", page.is_visible("#authEmail") and page.is_visible("#authPassword"))
    check(f"{label}: modal has signup tab", page.is_visible("#authTabSignup"))
    shot_dir = SHOTS
    shot_dir.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(shot_dir / f"live-auth-modal-{shots_tag}.png"))
    check(f"{label}: login modal screenshot saved", (shot_dir / f"live-auth-modal-{shots_tag}.png").exists())
    check(f"{label}: no horizontal overflow with modal open", overflow_px(page) <= 1, overflow_px(page))
    page.click("#authClose")
    wait_modal_closed(page)
    check(f"{label}: login modal closes", not modal_open(page))

    # ---------- guest copy allowed
    page.click("#copyAllBtn")
    page.wait_for_timeout(400)
    toast_ok = page.evaluate("() => { const t0 = document.getElementById('toast'); return !!t0 && !t0.hidden && /복사/.test(t0.textContent); }")
    check(f"{label}: guest copy-all allowed (toast)", toast_ok)
    if toast_ok:
        clip = page.evaluate("() => navigator.clipboard.readText().catch(() => '')")
        check(f"{label}: guest clipboard holds names", len((clip or "").strip().split("\n")) >= 8, len(clip or ""))

    # ---------- guest favorite gate → one-line notice
    page.click("#resultsGrid .name-card .fav-btn")
    wait_modal(page)
    mt = modal_texts(page)
    check(f"{label}: guest favorite click opens login modal", modal_open(page))
    check(f"{label}: favorite gate notice = 로그인하면 영구 저장 & 무제한 사용", mt["sub"].strip() == "로그인하면 영구 저장 & 무제한 사용", mt["sub"])
    page.click("#authClose")
    wait_modal_closed(page)
    check(f"{label}: guest favorite not added while logged out", page.inner_text("#favCount").strip() == "0", page.inner_text("#favCount"))

    # ---------- guest .txt download gate
    page.click("#downloadTxtBtn")
    wait_modal(page)
    check(f"{label}: guest .txt download click opens login modal", modal_open(page))
    page.click("#authClose")
    wait_modal_closed(page)

    # ---------- guest favorites (saved list) open gate
    page.click("#favOpen")
    wait_modal(page)
    check(f"{label}: guest favorites button opens login modal", modal_open(page))
    page.click("#authClose")
    wait_modal_closed(page)

    # ---------- signup (desktop) / login (mobile) with the single test account
    page.click("#authOpenBtn")
    wait_modal(page)
    if is_mobile:
        page.click("#authTabLogin")
        page.fill("#authEmail", email)
        page.fill("#authPassword", PASSWORD)
        with page.expect_response(lambda r: r.url.endswith("/api/auth/login") and r.request.method == "POST", timeout=30000) as ri:
            page.click("#authSubmit")
    else:
        page.click("#authTabSignup")
        check(f"{label}: signup tab switches submit label", "가입" in modal_texts(page)["submit"], modal_texts(page)["submit"])
        page.fill("#authEmail", email)
        page.fill("#authPassword", PASSWORD)
        with page.expect_response(lambda r: r.url.endswith("/api/auth/signup") and r.request.method == "POST", timeout=30000) as ri:
            page.click("#authSubmit")
    ra = ri.value
    check(f"{label}: {'login' if is_mobile else 'signup'} → 200 with token", ra.status == 200, f"status={ra.status}")
    wait_modal_closed(page)
    page.wait_for_timeout(500)
    check(f"{label}: modal closed after auth", not modal_open(page))
    local_part = email.split("@")[0]
    prefix = local_part if len(local_part) <= 14 else local_part[:13] + "…"
    check(f"{label}: header shows email prefix + logout", page.is_visible("#userChip") and page.inner_text("#userEmail").strip() == prefix and page.is_visible("#logoutBtn"), page.inner_text("#userEmail") if page.is_visible("#userEmail") else "hidden")
    check(f"{label}: header login button hidden when logged in", not page.is_visible("#authOpenBtn"))
    check(f"{label}: trial badge hidden when logged in", not page.is_visible("#trialBadge"))

    # ---------- logged in: unlimited generate works, no modal
    r3 = click_gen_button(page)
    wait_names(page)
    check(f"{label}: logged-in generate → 200, unlimited", r3.status == 200 and not modal_open(page), f"status={r3.status}")

    # ---------- logged in: favorite works + saved list shows it
    page.click("#resultsGrid .name-card .fav-btn")
    page.wait_for_timeout(500)
    check(f"{label}: logged-in favorite increments fav count", page.inner_text("#favCount").strip() == "1", page.inner_text("#favCount"))
    page.click("#favOpen")
    page.wait_for_selector("#favOverlay:not([hidden])", timeout=10000)
    items = len(page.query_selector_all("#favList .fav-item"))
    check(f"{label}: favorites modal lists saved name", items == 1, items)
    page.click("#favClose")
    page.wait_for_timeout(200)

    # ---------- logged in: .txt download works
    with page.expect_download(timeout=15000) as di:
        page.click("#downloadTxtBtn")
    dl = di.value
    check(f"{label}: logged-in .txt download works", dl.suggested_filename.startswith("namecraft-") and dl.suggested_filename.endswith(".txt"), dl.suggested_filename)

    # ---------- logout
    page.click("#logoutBtn")
    page.wait_for_timeout(800)
    check(f"{label}: logout shows login button again", page.is_visible("#authOpenBtn") and not page.is_visible("#userChip"))
    wait_trial_badge(page, "0/2")
    check(f"{label}: after logout trial badge visible (server count 0)", "0/2" in page.inner_text("#trialBadge"), page.inner_text("#trialBadge"))

    # ---------- final checks
    check(f"{label}: console errors 0", len(errors) == 0, " | ".join(errors[:5]))
    ov = overflow_px(page)
    check(f"{label}: horizontal overflow 0", ov <= 1, ov)
    page.screenshot(path=str(shot_dir / f"live-home-{shots_tag}.png"))
    context.close()


def main():
    global SHOTS
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="https://yjun-namecraft.pages.dev/")
    ap.add_argument("--cleanup", choices=["cf", "none", "local"], default="cf")
    ap.add_argument("--email", default="")
    ap.add_argument("--shots-dir", default=str(SHOTS))
    args = ap.parse_args()
    SHOTS = Path(args.shots_dir)
    SHOTS.mkdir(parents=True, exist_ok=True)
    base = args.base
    stamp = time.strftime("%m%d%H%M%S")
    email = args.email or f"namecraft.qa.{stamp}@example.com"

    before = []
    if args.cleanup == "cf":
        before, err = kv_list("")
        if err:
            print("KV list failed:", err)
            sys.exit(2)
        print("KV keys before:", len(before), before[:10])

    headless = os.environ.get("HEADLESS", "1") != "0"
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        try:
            run_flow(browser, base, stamp, {"width": 1280, "height": 800}, False, email, "1280x800")
        except Exception as e:
            traceback.print_exc()
            check("desktop flow completed", False, repr(e)[:600])
        if args.cleanup == "cf":
            out, err = cleanup_created(before, only_prefix="trial:")
            check("KV cleanup between viewports: trial:* test keys deleted", err is None and all(x["ok"] for x in out), f"{out} {err}")
        elif args.cleanup == "local":
            out, err = local_reset(base, "trial")
            check("local KV reset between viewports: trial:* deleted", err is None, f"{out} {err}")
        try:
            run_flow(browser, base, stamp, {"width": 390, "height": 844}, True, email, "390x844")
        except Exception as e:
            traceback.print_exc()
            check("mobile flow completed", False, repr(e)[:600])
        browser.close()

    cleanup = []
    if args.cleanup == "cf":
        cleanup, err = cleanup_created(before)
        after, err2 = kv_list("")
        check("KV cleanup: every key created by this run deleted", err is None and all(x["ok"] for x in cleanup), f"{cleanup} {err}")
        check("KV cleanup: KV keys equal pre-run state ([] if it started empty)", err2 is None and sorted(after) == sorted(before), f"before={before} after={after}")
        print("KV keys after:", after)
    elif args.cleanup == "local":
        cleanup, err = local_reset(base, "all")
        check("local KV reset after run: all test keys deleted", err is None, f"{cleanup} {err}")

    passed = sum(1 for r in RESULTS if r["ok"])
    total = len(RESULTS)
    print(f"\n=== NameCraft auth gate verification: {passed}/{total} PASS ===")
    (SHOTS / "verify_auth_results.json").write_text(json.dumps({
        "base": base, "time": time.strftime("%Y-%m-%d %H:%M:%S"), "email": email,
        "passed": passed, "total": total, "results": RESULTS,
        "kv_cleanup": cleanup, "kv_before": before,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
