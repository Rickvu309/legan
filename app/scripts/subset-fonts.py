import hashlib
import io
import json
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

FONTS = Path(__file__).resolve().parent.parent / "src" / "design-system" / "fonts"
MANIFEST = FONTS / "subsets.json"

STYLES = [
    {"style": "normal", "source": "InterVariable.woff2", "stem": "InterVariable"},
    {"style": "italic", "source": "InterVariable-Italic.woff2", "stem": "InterVariable-Italic"},
]

LEFT_TO_EMOJI_FONTS = {0x2B1C}

BROWSER_DEFAULT_FEATURES = ["rvrn", "ccmp", "locl", "mark", "mkmk", "kern", "liga", "clig", "calt", "rlig", "curs", "dist", "abvm", "blwm", "abvs", "blws"]

APP_FEATURES = ["calt", "case", "cpsp", "cv08", "kern", "tnum", "zero"]

PRIMARY = [
    (0x0000, 0x00FF),
    (0x0102, 0x0103),
    (0x0110, 0x0111),
    (0x0128, 0x0129),
    (0x0131, 0x0131),
    (0x0152, 0x0153),
    (0x0168, 0x0169),
    (0x01A0, 0x01A1),
    (0x01AF, 0x01B0),
    (0x02BB, 0x02BC),
    (0x02C6, 0x02C6),
    (0x02DA, 0x02DA),
    (0x02DC, 0x02DC),
    (0x0300, 0x0323),
    (0x1EA0, 0x1EF9),
    (0x2000, 0x206F),
    (0x20A0, 0x20CF),
    (0x2113, 0x2113),
    (0x2116, 0x2116),
    (0x2122, 0x2122),
    (0x2190, 0x2199),
    (0x21A9, 0x21AA),
    (0x21B0, 0x21B5),
    (0x21E4, 0x21E7),
    (0x2212, 0x2212),
    (0x2248, 0x2248),
    (0x2260, 0x2260),
    (0x2264, 0x2265),
    (0x2303, 0x2305),
    (0x2318, 0x2318),
    (0x2325, 0x2327),
    (0x232B, 0x232B),
    (0x238B, 0x238B),
    (0x2713, 0x2713),
    (0x2764, 0x2764),
    (0xFEFF, 0xFEFF),
    (0xFFFD, 0xFFFD),
]

SECONDARIES = [
    ("cyrillic", [(0x0400, 0x052F), (0x1C80, 0x1C8F), (0x2DE0, 0x2DFF), (0xA640, 0xA69F)]),
    ("greek", [(0x0370, 0x03FF), (0x1F00, 0x1FFF)]),
    ("latin-ext", [(0x0100, 0x036F), (0x1D00, 0x1EFF), (0x2C60, 0x2C7F), (0xA720, 0xA7FF)]),
    ("symbols", [(0x0000, 0x10FFFF)]),
]


def within(codepoint, ranges):
    return any(start <= codepoint <= end for start, end in ranges)


def runs(codepoints):
    found = []
    for codepoint in sorted(codepoints):
        if found and found[-1][1] == codepoint - 1:
            found[-1][1] = codepoint
        else:
            found.append([codepoint, codepoint])
    return [tuple(run) for run in found]


def css_range(ranges):
    return ", ".join(f"U+{start:X}" if start == end else f"U+{start:X}-{end:X}" for start, end in ranges)


def feature_tags(font):
    return {record.FeatureTag for tag in ("GSUB", "GPOS") if tag in font for record in font[tag].table.FeatureList.FeatureRecord}


def kept_features(font):
    return sorted(feature_tags(font) & set(BROWSER_DEFAULT_FEATURES + APP_FEATURES))


def options(font):
    chosen = subset.Options()
    chosen.flavor = "woff2"
    chosen.layout_features = kept_features(font)
    chosen.layout_scripts = ["*"]
    chosen.name_IDs = ["*"]
    chosen.name_languages = ["*"]
    chosen.name_legacy = True
    chosen.notdef_glyph = True
    chosen.notdef_outline = True
    chosen.recommended_glyphs = True
    chosen.glyph_names = False
    chosen.hinting = True
    chosen.legacy_kern = True
    chosen.prune_unicode_ranges = False
    chosen.prune_codepage_ranges = False
    chosen.drop_tables = []
    return chosen


def subset_bytes(source, codepoints):
    font = TTFont(source, recalcBBoxes=False, recalcTimestamp=False)
    subsetter = subset.Subsetter(options(font))
    subsetter.populate(unicodes=codepoints)
    subsetter.subset(font)
    font.flavor = "woff2"
    written = io.BytesIO()
    font.save(written)
    return written.getvalue()


def plan(style):
    mapped = set(TTFont(FONTS / style["source"]).getBestCmap()) - LEFT_TO_EMOJI_FONTS
    primary = {codepoint for codepoint in mapped if within(codepoint, PRIMARY)}
    taken = set(primary)
    parts = [("primary", primary, PRIMARY)]
    for name, ranges in SECONDARIES:
        chosen = {codepoint for codepoint in mapped - taken if within(codepoint, ranges)}
        taken |= chosen
        parts.append((name, chosen, runs(chosen)))
    assert taken == mapped
    return parts


def build():
    entries = []
    outputs = {}
    for style in STYLES:
        for name, codepoints, ranges in plan(style):
            filename = f"{style['stem']}-{name}.woff2"
            data = subset_bytes(FONTS / style["source"], codepoints)
            outputs[filename] = data
            entries.append({
                "file": filename,
                "style": style["style"],
                "role": "primary" if name == "primary" else "secondary",
                "unicodeRange": css_range(ranges),
                "codepoints": css_range(runs(codepoints)),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            })
    manifest = json.dumps({"source": {s["style"]: s["source"] for s in STYLES}, "keptFeatures": {s["style"]: kept_features(TTFont(FONTS / s["source"])) for s in STYLES}, "subsets": entries}, indent=2) + "\n"
    return outputs, manifest


def css(manifest):
    faces = []
    for entry in json.loads(manifest)["subsets"]:
        faces.append(
            "@font-face {\n"
            '  font-family: "Inter Variable";\n'
            f'  src: url("./{entry["file"]}") format("woff2");\n'
            f"  font-style: {entry['style']};\n"
            "  font-weight: 100 900;\n"
            "  font-display: swap;\n"
            f"  unicode-range: {entry['unicodeRange']};\n"
            "}\n"
        )
    return faces


def stylesheet(manifest):
    current = (FONTS / "inter.css").read_text()
    body = current[current.index("body {"):]
    return "\n".join(css(manifest)) + "\n" + body


def main(arguments):
    outputs, manifest = build()
    expected = {**{name: data for name, data in outputs.items()}, "subsets.json": manifest.encode(), "inter.css": stylesheet(manifest).encode()}
    if "--check" in arguments:
        stale = [name for name, data in expected.items() if not (FONTS / name).exists() or (FONTS / name).read_bytes() != data]
        if stale:
            print("Stale font subsets, rerun app/scripts/subset-fonts.py: " + ", ".join(stale))
            return 1
        print(f"{len(outputs)} font subsets match their sources.")
        return 0
    for name, data in expected.items():
        (FONTS / name).write_bytes(data)
    for entry in json.loads(manifest)["subsets"]:
        print(f"{entry['file']}: {entry['bytes']} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
