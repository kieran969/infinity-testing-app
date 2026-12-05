"""Fictional sample nameplates, label photos and PWA icons. Not real customer gear."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "public" / "samples"
ICONS = ROOT / "public" / "icons"
LOGO = ROOT / "public" / "brand" / "logo.png"
SAMPLES.mkdir(parents=True, exist_ok=True)
ICONS.mkdir(parents=True, exist_ok=True)

INK = (18, 18, 18)
SUN = (248, 195, 33)
PAPER = (245, 243, 237)
WHITE = (255, 255, 255)
METAL = (214, 210, 200)
RED = (161, 44, 44)

def font(size, bold=False):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()

def plate(path, title, rows):
    img = Image.new("RGB", (980, 620), METAL)
    d = ImageDraw.Draw(img)
    d.rectangle((18, 18, 962, 602), outline=INK, width=6)
    d.rectangle((36, 36, 944, 108), fill=INK)
    d.text((52, 52), title, fill=SUN, font=font(36, True))
    y = 132
    for label, value in rows:
        d.text((52, y), label, fill=(80, 76, 68), font=font(20, True))
        d.text((280, y - 4), value, fill=INK, font=font(28, True))
        y += 52
    d.text((52, 570), "FICTIONAL SAMPLE  ·  NOT A REAL NAMEPLATE", fill=(90, 86, 78), font=font(16, True))
    img.save(path)

plate(SAMPLES / "inverter-nameplate.png", "FRONIUS  INVERTER", [
    ("Make", "Fronius"),
    ("Model", "Primo GEN24 6.0 Plus"),
    ("Serial", "3147559012"),
    ("AC power", "6.0 kW   6.0 kVA"),
    ("AC output", "230 V   1~   50 Hz"),
    ("DC max", "600 V"),
    ("Standard", "AS/NZS 4777.2  Australia A"),
])

plate(SAMPLES / "battery-nameplate.png", "BYD  BATTERY-BOX", [
    ("Make", "BYD"),
    ("Model", "Battery-Box Premium HVS 10.2"),
    ("Serial", "BYDHVS88421"),
    ("Energy", "10.24 kWh"),
    ("Nominal V", "409.6 V"),
    ("Chemistry", "LiFePO4"),
    ("Standard", "AS/NZS 5139"),
])

plate(SAMPLES / "panel-nameplate.png", "JINKO SOLAR  MODULE", [
    ("Make", "Jinko"),
    ("Model", "Tiger Neo JKM440N-54HL4"),
    ("Pmax", "440 W"),
    ("Voc", "39.40 V"),
    ("Isc", "13.86 A"),
    ("Vmp / Imp", "32.81 V   /   13.41 A"),
    ("Max system", "1500 V DC"),
])

def sticker(draw, xy, text, w, h, fill=SUN, color=INK, smudged=False):
    x, y = xy
    draw.rectangle((x, y, x + w, y + h), fill=fill, outline=INK, width=3)
    draw.text((x + 10, y + 8), text, fill=color, font=font(18, True))
    if smudged:
        draw.line((x + 8, y + 14, x + w - 12, y + h - 10), fill=(40, 40, 40), width=8)
        draw.line((x + 20, y + h - 12, x + w - 16, y + 12), fill=(60, 60, 60), width=5)

def label_photo(path, heading, stickers, note):
    height = 150 + sum(spec.get("h", 58) + 14 for spec in stickers) + 70
    img = Image.new("RGB", (980, height), (70, 72, 74))
    d = ImageDraw.Draw(img)
    d.rectangle((28, 28, 952, height - 28), fill=(48, 50, 52), outline=(20, 20, 20), width=4)
    d.text((48, 44), heading, fill=WHITE, font=font(26, True))
    y = 96
    for spec in stickers:
        h = spec.get("h", 58)
        sticker(d, (48, y), spec["text"], spec.get("w", 860), h, spec.get("fill", SUN), spec.get("color", INK), spec.get("smudged", False))
        y += h + 14
    d.text((48, y + 8), note, fill=(210, 206, 196), font=font(16))
    img.save(path)

label_photo(
    SAMPLES / "inverter-labels.png",
    "INVERTER  —  sample label photo",
    [
        {"text": "INVERTER AC ISOLATOR"},
        {"text": "PV ARRAY DC ISOLATOR — DO NOT OPEN UNDER LOAD", "h": 70},
        {"text": "PV ARRAY DC ISOLATOR   (rooftop)"},
        {"text": "SHUTDOWN PROCEDURE"},
        {"text": "SOLAR PV INVERTER"},
    ],
    "Fictional sample. Labels are legible and match the inverter list.",
)

label_photo(
    SAMPLES / "battery-labels.png",
    "BATTERY  —  sample label photo",
    [
        {"text": "BATTERY ENERGY STORAGE SYSTEM  LiFePO4  409.6 V", "h": 70},
        {"text": "BATTERY ISOLATOR", "smudged": True},
        {"text": "SHUTDOWN PROCEDURE"},
        {"text": "RESTRICTED ACCESS — BATTERY SYSTEM"},
        {"text": "BACKUP SUPPLY"},
    ],
    "Fictional sample. Isolator label is scuffed and not legible.",
)

label_photo(
    SAMPLES / "switchboard-labels.png",
    "MAIN SWITCHBOARD  —  sample label photo",
    [
        {"text": "WARNING: MULTIPLE SUPPLIES — ISOLATE ALL SUPPLIES", "h": 64},
        {"text": "WARNING: MULTIPLE SUPPLIES — ALTERNATIVE SUPPLY", "h": 64},
        {"text": "MAIN SWITCH (NORMAL SUPPLY)"},
        {"text": "MAIN SWITCH (INVERTER SUPPLY)"},
        {"text": "MAIN SWITCH (BATTERY SUPPLY)"},
        {"text": "PV SYSTEM", "fill": (230, 220, 80)},
        {"text": "SOLAR DC"},
        {"text": "BACKUP CIRCUIT"},
    ],
    "Fictional sample. No shutdown procedure. Emergency sign has no voltage.",
)

def icon(size, dest, pad_ratio):
    canvas = Image.new("RGBA", (size, size), INK + (255,))
    logo = Image.open(LOGO).convert("RGBA")
    inner = int(size * pad_ratio)
    logo.thumbnail((inner, inner), Image.Resampling.LANCZOS)
    x = (size - logo.width) // 2
    y = (size - logo.height) // 2
    canvas.alpha_composite(logo, (x, y))
    # yellow bar so the icon reads as Infinity even at small size
    bar = Image.new("RGBA", (size, max(8, size // 18)), SUN + (255,))
    canvas.alpha_composite(bar, (0, size - bar.height))
    canvas.convert("RGB").save(dest, "PNG")

icon(192, ICONS / "icon-192.png", 0.72)
icon(512, ICONS / "icon-512.png", 0.68)
icon(180, ICONS / "apple-touch-icon.png", 0.70)
icon(512, ICONS / "icon-maskable-512.png", 0.52)
print("samples and icons written")
