#!/usr/bin/env python3
"""Convert captured DOM JSON (capture.mjs) into a Penpot v3 file with library-linked colours and typographies.

    python3 build_penpot.py --captures captures/ --out app.penpot --name "My app" [--tokens tokens.json] [--order a,b,c]

tokens.json (optional): {"colors": {"#082D55": "brand/navy-900"}, "sizes": {"14": "body"}}
Standard library only. Format facts: references/penpot-format.md.
"""
import argparse
import json
import re
import uuid
import zipfile
from pathlib import Path

ZERO = "00000000-0000-0000-0000-000000000000"
NOW = "2026-01-01T00:00:00.000000Z"
IDENT = {"a": 1, "b": 0, "c": 0, "d": 1, "e": 0, "f": 0}  # Penpot matrices are objects, not arrays
HERE = Path(__file__).resolve().parent
MIGRATIONS = json.loads((HERE / "migrations.json").read_text())  # all applied, or the importer re-runs them and fails
DATA_VERSION = 67
FEATURES = ["components/v2", "layout/grid"]

FILE_ID = str(uuid.uuid4())
NAMED: dict = {"#FFFFFF": "base/white", "#000000": "base/black"}
SIZE_NAME: dict = {}
COLORS: dict = {}  # HEX -> (id, name)
TYPOS: dict = {}


def uid():
    return str(uuid.uuid4())


def rect_pts(x, y, w, h):
    return [{"x": x, "y": y}, {"x": x + w, "y": y}, {"x": x + w, "y": y + h}, {"x": x, "y": y + h}]


def color_ref(hexv):
    hexv = hexv.upper()
    if hexv not in COLORS:
        COLORS[hexv] = (uid(), NAMED.get(hexv, f"other/{hexv}"))
    return COLORS[hexv][0]


def fill(c, k=1.0):
    return {"fillColor": c["hex"], "fillOpacity": round(c["a"] * k, 3), "fillColorRefId": color_ref(c["hex"]), "fillColorRefFile": FILE_ID}


def stroke(c, width, k=1.0):
    return {"strokeColor": c["hex"], "strokeOpacity": round(c["a"] * k, 3), "strokeStyle": "solid", "strokeWidth": round(width, 2),
            "strokeAlignment": "inner", "strokeColorRefId": color_ref(c["hex"]), "strokeColorRefFile": FILE_ID}


def typo_for(t):
    mono = t["mono"]
    size = round(t["size"])
    w = str(t["weight"])
    weight = w if w in ("500", "600", "700", "800") else "400"
    lh = round(t["lh"] / t["size"], 2) if t["lh"] else 1.2
    ls = round(t["ls"], 2)
    tr = t["transform"] if t["transform"] in ("uppercase", "lowercase", "capitalize") else "none"
    key = (mono, size, weight, t["italic"], lh, ls, tr)
    if key not in TYPOS:
        fam, fid = ("Roboto Mono", "gfont-roboto-mono") if mono else ("Inter", "gfont-inter")
        variant = ("italic" if t["italic"] else "regular") if weight == "400" else weight + ("italic" if t["italic"] else "")
        nm = f"{'Mono' if mono else 'UI'}/{SIZE_NAME.get(str(size), str(size) + 'px')} {weight}" + (f" {tr}" if tr != "none" else "")
        TYPOS[key] = {"id": uid(), "name": nm, "fontId": fid, "fontFamily": fam, "fontVariantId": variant, "fontSize": str(size),
                      "fontWeight": weight, "fontStyle": "italic" if t["italic"] else "normal", "lineHeight": str(lh),
                      "letterSpacing": str(ls), "textTransform": tr}
    return TYPOS[key]


class Pg:
    def __init__(self, name):
        self.id, self.name, self.objects, self.top = uid(), name, {}, []

    def base(self, typ, name, x, y, w, h, parent, frame):
        sid = uid()
        w, h = max(w, 0.01), max(h, 0.01)
        sh = {"id": sid, "name": name[:60], "type": typ, "x": x, "y": y, "width": w, "height": h,
              "selrect": {"x": x, "y": y, "width": w, "height": h, "x1": x, "y1": y, "x2": x + w, "y2": y + h},
              "points": rect_pts(x, y, w, h), "transform": IDENT, "transformInverse": IDENT, "parentId": parent, "frameId": frame,
              "pageId": self.id, "constraintsH": "left", "constraintsV": "top", "rotation": 0}
        self.objects[sid] = sh
        return sh


def add_box(pg, bd, it):
    o, x, y, w, h = it["o"], it["x"], it["y"], it["w"], it["h"]
    bw, bc, rad = it["bw"], it["bc"], it["rad"]
    uniform = len(set(bw)) == 1 and bw[0] > 0 and all(c and c == bc[0] for c in bc)
    sh = pg.base("rect", it["name"], x, y, w, h, bd["id"], bd["id"])
    sh["fills"] = [fill(it["bg"], o)] if it["bg"] else []
    sh["strokes"] = [stroke(bc[0], bw[0], o)] if uniform else []
    for k, r in zip(("r1", "r2", "r3", "r4"), rad):
        sh[k] = round(r, 2)
    bd["shapes"].append(sh["id"])
    if not uniform:  # per-side borders as thin rectangles
        for i, nm in enumerate(("top", "right", "bottom", "left")):
            if bw[i] > 0 and bc[i]:
                geo = {"top": (x, y, w, bw[i]), "right": (x + w - bw[i], y, bw[i], h),
                       "bottom": (x, y + h - bw[i], w, bw[i]), "left": (x, y, bw[i], h)}[nm]
                s2 = pg.base("rect", f"border-{nm}", *geo, bd["id"], bd["id"])
                s2["fills"], s2["strokes"] = [fill(bc[i], o)], []
                bd["shapes"].append(s2["id"])


def add_icon(pg, bd, it):
    sh = pg.base("rect", it["name"], it["x"], it["y"], it["w"], it["h"], bd["id"], bd["id"])
    c = {"hex": it["color"] or "#000000", "a": 1}
    sh["fills"], sh["strokes"] = [fill(c, 0.25 * it["o"])], [stroke(c, 1, it["o"])]
    for k in ("r1", "r2", "r3", "r4"):
        sh[k] = 2
    bd["shapes"].append(sh["id"])


def add_text(pg, bd, it):
    ty = typo_for(it)
    col = it["color"] or {"hex": "#000000", "a": 1}
    slack = max(4.0, it["w"] * 0.06)  # a different font may be wider: avoid wrapping
    x = it["x"] - (slack if it["align"] in ("right", "end") else slack / 2 if it["align"] == "center" else 0)
    sh = pg.base("text", it["text"][:40], x, it["y"], it["w"] + slack, it["h"], bd["id"], bd["id"])
    style = {k: v for k, v in ty.items() if k not in ("id", "name")}
    style.update({"textAlign": it["align"] if it["align"] in ("left", "right", "center", "justify") else "left",
                  "textDecoration": "underline" if "underline" in (it.get("deco") or "") else "none", "textDirection": "ltr",
                  "fills": [fill(col, it["o"])], "typographyRefId": ty["id"], "typographyRefFile": FILE_ID})
    paras = [{"type": "paragraph", **style, "children": [{"text": line, **style}]} for line in it["text"].split("\n")]
    sh["content"] = {"type": "root", "vAlign": "top", "children": [{"type": "paragraph-set", "children": paras}]}
    sh["growType"], sh["fills"] = "fixed", []
    bd["shapes"].append(sh["id"])


def build_page(cap):
    pg = Pg(cap["name"])
    bd = pg.base("frame", f"{cap['name']} · {cap.get('path', '')}", 0, 0, cap["width"], round(cap["height"]), ZERO, ZERO)
    bd.update({"shapes": [], "fills": [fill({"hex": "#FFFFFF", "a": 1})], "strokes": [], "showContent": True, "hideInViewer": False})
    pg.top.append(bd["id"])
    for it in cap["items"]:
        {"box": add_box, "icon": add_icon}.get(it["k"], add_text)(pg, bd, it)
    return pg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--captures", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--name", default="App screens")
    ap.add_argument("--tokens")
    ap.add_argument("--order", help="comma-separated capture ids; others follow alphabetically")
    a = ap.parse_args()
    if a.tokens:
        t = json.loads(Path(a.tokens).read_text())
        NAMED.update({k.upper(): v for k, v in t.get("colors", {}).items()})
        SIZE_NAME.update({str(k): v for k, v in t.get("sizes", {}).items()})
    cdir = Path(a.captures)
    files = {p.stem: p for p in cdir.glob("*.json")}
    ids = [i for i in (a.order.split(",") if a.order else []) if i in files] + sorted(i for i in files if i not in (a.order or "").split(","))
    pages = [build_page(json.loads(files[i].read_text())) for i in ids]
    manifest = {"type": "penpot/export-files", "version": 1, "generatedBy": "appscreen-to-penpot", "refer": "penpot",
                "files": [{"id": FILE_ID, "name": a.name, "features": FEATURES}], "relations": []}
    meta = {"id": FILE_ID, "name": a.name, "revn": 1, "vern": 0, "version": DATA_VERSION, "createdAt": NOW, "modifiedAt": NOW,
            "isShared": False, "features": FEATURES, "migrations": MIGRATIONS, "options": {}}
    with zipfile.ZipFile(a.out, "w", zipfile.ZIP_DEFLATED) as z:
        w = lambda p, d: z.writestr(p, json.dumps(d, separators=(",", ":")))
        w("manifest.json", manifest)
        w(f"files/{FILE_ID}.json", meta)
        for i, pg in enumerate(pages):
            base = f"files/{FILE_ID}/pages/{pg.id}"
            w(base + ".json", {"id": pg.id, "name": pg.name, "index": i, "background": "#E8ECEF"})
            root = {"id": ZERO, "name": "Root Frame", "type": "frame", "x": 0, "y": 0, "width": 0.01, "height": 0.01,
                    "selrect": {"x": 0, "y": 0, "width": 0.01, "height": 0.01, "x1": 0, "y1": 0, "x2": 0.01, "y2": 0.01},
                    "points": rect_pts(0, 0, 0.01, 0.01), "transform": IDENT, "transformInverse": IDENT, "parentId": ZERO,
                    "frameId": ZERO, "pageId": pg.id, "shapes": pg.top, "fills": [{"fillColor": "#FFFFFF", "fillOpacity": 1}],
                    "strokes": [], "rotation": 0, "constraintsH": "scale", "constraintsV": "scale"}
            w(f"{base}/{ZERO}.json", root)
            for sid, sh in pg.objects.items():
                w(f"{base}/{sid}.json", sh)
        for hexv, (cid, nm) in COLORS.items():
            path, _, leaf = nm.rpartition("/")
            w(f"files/{FILE_ID}/colors/{cid}.json", {"id": cid, "name": leaf, "path": path or "colors", "color": hexv, "opacity": 1})
        for t in TYPOS.values():
            path, _, leaf = t["name"].rpartition("/")
            w(f"files/{FILE_ID}/typographies/{t['id']}.json", {**t, "name": leaf, "path": path or "text"})
    n = sum(len(p.objects) for p in pages)
    print(f"wrote {a.out}: {len(pages)} pages, {n} shapes, {len(COLORS)} library colours, {len(TYPOS)} library typographies")


if __name__ == "__main__":
    main()
