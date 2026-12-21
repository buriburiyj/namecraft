#!/usr/bin/env python3
"""Generate NameCraft PWA icons (svg, 192, 512, maskable, apple-touch) and og-image.png."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
PUB = ROOT / "public"

F_BOLD = "/workspace/.fonts/NanumSquareRoundB.ttf"
F_REG = "/workspace/.fonts/NanumSquareRoundR.ttf"

BG = (9, 13, 30, 255)
VIOLET = (139, 124, 255)
CYAN = (63, 216, 255)
PINK = (255, 107, 203)
GOLD = (255, 209, 102)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient_img(w, h, c1, c2, diag=True):
    img = Image.new("RGB", (w, h), c1)
    d = ImageDraw.Draw(img)
    if diag:
        steps = w + h
        for i in range(steps):
            t = i / max(1, steps - 1)
            col = lerp(c1, c2, t)
            d.line([(i, 0), (0, i)], fill=col, width=1) if i < 1 else None
            # draw diagonal band by shifting
            d.line([(i, 0), (i + h, h)], fill=col, width=2)
    else:
        for x in range(w):
            t = x / max(1, w - 1)
            d.line([(x, 0), (x, h)], fill=lerp(c1, c2, t), width=1)
    return img


def sparkle_points(cx, cy, R, r_ratio=0.30):
    r = R * r_ratio
    return [
        (cx, cy - R), (cx + r, cy - r), (cx + R, cy), (cx + r, cy + r),
        (cx, cy + R), (cx - r, cy + r), (cx - R, cy), (cx - r, cy - r),
    ]


def make_icon(size, maskable=False):
    S = 2
    big = size * S
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if maskable:
        d.rectangle([0, 0, big, big], fill=BG)
        scale = 0.68
    else:
        radius = int(big * 0.24)
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=radius, fill=BG)
        scale = 1.0

    # corner glows
    glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([big * 0.00, -big * 0.18, big * 0.78, big * 0.58], fill=(139, 124, 255, 120))
    gd.ellipse([big * 0.45, big * 0.50, big * 1.12, big * 1.18], fill=(63, 216, 255, 95))
    glow = glow.filter(ImageFilter.GaussianBlur(big * 0.10))
    if not maskable:
        clip = Image.new("L", (big, big), 0)
        ImageDraw.Draw(clip).rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * 0.24), fill=255)
        glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", (big, big), 0), clip))
    img = Image.alpha_composite(img, glow)

    # gradient sparkle
    c = big / 2
    R = big * 0.33 * scale
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).polygon(sparkle_points(c, c * 1.02, R), fill=255)
    grad = gradient_img(big, big, (185, 170, 255), (63, 216, 255))
    grad_rgba = grad.convert("RGBA")
    grad_rgba.putalpha(mask)
    img = Image.alpha_composite(img, grad_rgba)

    # small secondary sparkles
    d = ImageDraw.Draw(img)
    for (ox, oy, rr, col) in [
        (c + R * 1.02, c - R * 0.86, R * 0.20, PINK),
        (c - R * 1.05, c + R * 0.78, R * 0.13, CYAN),
    ]:
        d.polygon(sparkle_points(ox, oy, rr, 0.34), fill=col + (255,))
    # center diamond cutout for depth
    d.polygon(sparkle_points(c, c * 1.02, R * 0.34, 0.36), fill=(9, 13, 30, 235))

    return img.resize((size, size), Image.LANCZOS)


def gradient_text(img, xy, text, font, c1, c2, anchor="la"):
    """Draw diagonal-gradient text onto an RGB/RGBA image."""
    mask = Image.new("L", img.size, 0)
    md = ImageDraw.Draw(mask)
    md.text(xy, text, font=font, fill=255, anchor=anchor)
    bbox = mask.getbbox()
    if not bbox:
        return
    x0, y0, x1, y1 = bbox
    w, h = max(1, x1 - x0), max(1, y1 - y0)
    grad = Image.new("RGB", (w, h), c1)
    gd = ImageDraw.Draw(grad)
    for y in range(h):
        for_t = y / max(1, h - 1)
        gd.line([(0, y), (w, y)], fill=lerp(c1, c2, for_t))
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    layer.paste(grad.convert("RGBA"), (x0, y0))
    layer.putalpha(mask)
    img.alpha_composite(layer)


def make_og():
    W, H = 1200, 630
    img = Image.new("RGBA", (W, H), (7, 10, 22, 255))
    d = ImageDraw.Draw(img)

    # glow blobs
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-180, -240, 560, 360], fill=(139, 124, 255, 125))
    gd.ellipse([760, -200, 1440, 340], fill=(63, 216, 255, 95))
    gd.ellipse([380, 420, 980, 940], fill=(255, 107, 203, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(110))
    img = Image.alpha_composite(img, glow)

    # faint grid
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    for x in range(0, W, 72):
        gd.line([(x, 0), (x, H)], fill=(150, 170, 255, 18), width=1)
    for y in range(0, H, 72):
        gd.line([(0, y), (W, y)], fill=(150, 170, 255, 18), width=1)
    img = Image.alpha_composite(img, grid)
    d = ImageDraw.Draw(img)

    f_brand = ImageFont.truetype(F_BOLD, 124)
    f_sub = ImageFont.truetype(F_BOLD, 42)
    f_pill = ImageFont.truetype(F_BOLD, 30)
    f_url = ImageFont.truetype(F_REG, 28)

    # brand lockup
    x, y = 84, 66
    d.text((x, y), "Name", font=f_brand, fill=(240, 244, 255))
    w1 = d.textlength("Name", font=f_brand)
    gradient_text(img, (x + w1 + 4, y), "Craft", f_brand, VIOLET, CYAN)

    # sparkle badge
    d = ImageDraw.Draw(img)
    bx, by, br = 1076, 130, 64
    badge = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge)
    bd.rounded_rectangle([bx - br, by - br, bx + br, by + br], radius=34, fill=(20, 28, 58, 255), outline=(139, 124, 255, 200), width=2)
    bd.polygon(sparkle_points(bx, by, br * 0.62), fill=CYAN + (255,))
    bd.polygon(sparkle_points(bx + br * 0.52, by - br * 0.56, br * 0.17, 0.36), fill=PINK + (255,))
    img = Image.alpha_composite(img, badge)

    d = ImageDraw.Draw(img)
    d.text((88, 226), "원하는 스타일로 딱 맞는 이름", font=f_sub, fill=(236, 241, 255))

    pills = [
        ("Lumi", "빛 + 미래 · 4글자 영어", CYAN),
        ("달빛서재", "달빛 아래 책 읽는 방 · 감성 한국어", VIOLET),
        ("Vexara", "판타지·사이버 · 두 단어 합성", PINK),
    ]
    py = 318
    for name, desc, color in pills:
        tw = d.textlength(name, font=f_pill)
        dw = d.textlength(desc, font=ImageFont.truetype(F_REG, 26))
        pw = int(tw + dw + 108)
        d.rounded_rectangle([88, py, 88 + pw, py + 68], radius=34, fill=(16, 23, 46, 235), outline=color, width=2)
        d.ellipse([112, py + 26, 130, py + 44], fill=color)
        d.text((146, py + 13), name, font=f_pill, fill=(240, 244, 255))
        d.text((146 + tw + 18, py + 18), desc, font=ImageFont.truetype(F_REG, 26), fill=(160, 174, 208))
        py += 84

    d.text((88, 572), "yjun-namecraft.pages.dev  ·  무료  ·  로그인 없음  ·  1회 10개", font=f_url, fill=(147, 160, 196))
    img.convert("RGB").save(PUB / "og-image.png", optimize=True)


def main():
    make_icon(192).save(OUT / "icon-192.png", optimize=True)
    make_icon(512).save(OUT / "icon-512.png", optimize=True)
    make_icon(512, maskable=True).save(OUT / "icon-maskable-512.png", optimize=True)
    make_icon(180).save(OUT / "apple-touch-icon.png", optimize=True)
    (OUT / "icon.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#b9aaff"/><stop offset="1" stop-color="#3fd8ff"/></linearGradient></defs>'
        '<rect width="64" height="64" rx="15" fill="#090d1e"/>'
        '<path d="M32 10 L37 27 L54 32 L37 37 L32 54 L27 37 L10 32 L27 27 Z" fill="url(#g)"/>'
        '<path d="M32 24 L35 29 L40 32 L35 35 L32 40 L29 35 L24 32 L29 29 Z" fill="#090d1e"/>'
        '<circle cx="50" cy="14" r="4" fill="#ff6bcb"/></svg>\n',
        encoding="utf-8",
    )
    make_og()
    print("icons:", sorted(p.name for p in OUT.glob("*")))
    print("og:", (PUB / "og-image.png").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
