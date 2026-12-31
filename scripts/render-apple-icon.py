from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

SIZE = 180
SCALE = 4
canvas = Image.new("RGBA", (SIZE * SCALE, SIZE * SCALE), (0, 0, 0, 0))
draw = ImageDraw.Draw(canvas)
s = SIZE * SCALE / 512
point = lambda x, y: (round(x * s), round(y * s))
lime = "#c6f078"
forest = "#203226"
draw.rounded_rectangle((0, 0, SIZE * SCALE - 1, SIZE * SCALE - 1), radius=round(128 * s), fill=lime)

def cubic(start, control1, control2, end, steps=24):
    points = []
    for index in range(steps + 1):
        t = index / steps
        u = 1 - t
        x = u**3 * start[0] + 3 * u**2 * t * control1[0] + 3 * u * t**2 * control2[0] + t**3 * end[0]
        y = u**3 * start[1] + 3 * u**2 * t * control1[1] + 3 * u * t**2 * control2[1] + t**3 * end[1]
        points.append(point(x, y))
    return points

shield = [point(256, 64), point(96, 128), point(96, 243)]
shield += cubic((96, 243), (96, 347), (163, 419), (256, 451))[1:]
shield += cubic((256, 451), (349, 419), (416, 347), (416, 243))[1:]
shield += [point(416, 128)]
draw.polygon(shield, fill=forest)
font_path = Path(r"C:\Windows\Fonts\arialbd.ttf")
font = ImageFont.truetype(str(font_path), round(192 * s))
draw.text(point(256, 288), "b.", font=font, fill=lime, anchor="mm", stroke_width=0)
canvas = canvas.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
canvas.save(Path(__file__).resolve().parents[1] / "public" / "apple-touch-icon.png", optimize=True)
