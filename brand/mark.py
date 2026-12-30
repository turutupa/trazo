"""Trazo's mark: a T written in one stroke with a broad nib. This file is its only source.

    python3 brand/mark.py        (needs Pillow, for the .png and .ico)

writes static/icon.svg, brand/mark.svg, brand/mark-dark.svg and desktop/icons/, and puts the same stroke into the opening
page, in static/index.html and desktop/ui/index.html (the paths o-s1, o-s2 and their masks o-m1, o-m2).
"""
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
START = (17, 37)                                   # the pen's way, in a square of 100: along the bar, round, and down
SEGS = [((27, 24), (43, 31), (57, 31)), ((70, 31), (84, 27), (83, 19)),
        ((82, 11), (66, 15), (59, 29)), ((52, 43), (47, 57), (46, 70)), ((45, 84), (57, 87), (69, 74))]
NIB, WIDE, THIN = 38, 11.5, 2.6                    # the nib's angle, and its width across and along
N = 60                                             # points in each piece
SHIFT = (-1.0, 3.5)                                # to the middle of the square
PAPER, NIGHT, INK, COPPER = "#F2EEE6", "#1C1A17", "#23211E", "#E9B184"


def way():
    out, p = [], START
    for a, b, c in SEGS:
        for i in range(N):
            t = i / N
            u = 1 - t
            x, y = (u**3 * p[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t**3 * c[k] for k in (0, 1))
            dx, dy = (3 * u * u * (a[k] - p[k]) + 6 * u * t * (b[k] - a[k]) + 3 * t * t * (c[k] - b[k]) for k in (0, 1))
            out.append((x + SHIFT[0], y + SHIFT[1], math.atan2(dy, dx)))
        p = c
    return out + [(p[0] + SHIFT[0], p[1] + SHIFT[1], out[-1][2])]


def widths(pts):
    """Thick across the nib, thin along it; the pen lands and lifts, so both ends taper."""
    n, w = len(pts), []
    for i, (_, _, d) in enumerate(pts):
        s = i / (n - 1)
        across = THIN + (WIDE - THIN) * abs(math.sin(d + math.radians(NIB))) ** 1.15
        w.append(across * min(1, .3 + s / .05 * .7) * min(1, .12 + (1 - s) / .16 * .88))
    for _ in range(14):
        w = [w[0]] + [(w[i - 1] + 2 * w[i] + w[i + 1]) / 4 for i in range(1, n - 1)] + [w[-1]]
    return w


def smooth(pts, first="M"):
    """A soft line through the middles between the points."""
    f = lambda v: f"{v:.1f}".rstrip("0").rstrip(".")
    out = f"{first}{f(pts[0][0])} {f(pts[0][1])}"
    for a, b in zip(pts[1:], pts[2:]):
        out += f"Q{f(a[0])} {f(a[1])} {f((a[0] + b[0]) / 2)} {f((a[1] + b[1]) / 2)}"
    return out + f"L{f(pts[-1][0])} {f(pts[-1][1])}"


def outline(pts, w, more=1.0):
    pick = sorted({*range(0, len(pts), 5), len(pts) - 1})
    side = lambda s: [(pts[i][0] - s * math.sin(pts[i][2]) * w[i] * more / 2, pts[i][1] + s * math.cos(pts[i][2]) * w[i] * more / 2) for i in pick]
    return smooth(side(1)) + smooth(side(-1)[::-1], "L") + "Z"


def line(pts):
    return smooth(pts[::10] + [pts[-1]])


def icon(ink=COPPER, ground=NIGHT, more=1.12):
    pts = way()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n  <title>Trazo</title>\n'
            f'  <rect width="100" height="100" rx="22" fill="{ground}"/>\n  <path fill="{ink}" d="{outline(pts, widths(pts), more)}"/>\n</svg>\n')


def bare(ink):
    pts = way()
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n  <title>Trazo</title>\n  <path fill="{ink}" d="{outline(pts, widths(pts))}"/>\n</svg>\n'


def picture(size, more):
    from PIL import Image, ImageDraw
    k = 8 if size <= 64 else 4
    img = Image.new("RGBA", (size * k, size * k))
    d, u = ImageDraw.Draw(img), size * k / 100
    d.rounded_rectangle((0, 0, size * k - 1, size * k - 1), radius=22 * u, fill=NIGHT)
    pts = way()
    for a, b, v in zip(pts, pts[1:], widths(pts)):
        for t in (0, .25, .5, .75):
            x, y, r = (a[0] + (b[0] - a[0]) * t) * u, (a[1] + (b[1] - a[1]) * t) * u, v * more / 2 * u
            d.ellipse((x - r, y - r, x + r, y + r), fill=COPPER)
    return img.resize((size, size), Image.LANCZOS)


def main():
    (ROOT / "static/icon.svg").write_text(icon(), encoding="utf-8")
    (ROOT / "brand/mark.svg").write_text(bare(INK), encoding="utf-8")
    (ROOT / "brand/mark-dark.svg").write_text(bare(COPPER), encoding="utf-8")
    pts, w, half = way(), widths(way()), 2 * N      # two halves, so the way back never shows before the pen is there
    parts = {"o-s1": outline(pts[:half + 6], w[:half + 6]), "o-m1": line(pts[:half + 11]),
             "o-s2": outline(pts[half - 5:], w[half - 5:]), "o-m2": line(pts[half - 10:])}
    for page in ("static/index.html", "desktop/ui/index.html"):
        text = (ROOT / page).read_text(encoding="utf-8")
        for name, d in parts.items():
            text, n = re.subn(rf'(<path id="{name}"[^>]*? d=")[^"]*"', lambda m, d=d: m.group(1) + d + '"', text)
            assert n == 1, (page, name)
        (ROOT / page).write_text(text, encoding="utf-8", newline="\n")
    picture(512, 1.12).save(ROOT / "desktop/icons/icon.png")
    sizes = [16, 24, 32, 48, 64, 128, 256]
    small = [picture(s, 1.4 if s <= 24 else 1.25 if s <= 48 else 1.12) for s in sizes]
    small[-1].save(ROOT / "desktop/icons/icon.ico", sizes=[(s, s) for s in sizes], append_images=small[:-1])


if __name__ == "__main__":
    main()
