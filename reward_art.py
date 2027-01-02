"""Turn an uploaded picture into a Bookshelf banner or badge."""

from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re

from PIL import Image, ImageOps, UnidentifiedImageError


MAX_BYTES = 10 * 1024 * 1024
MAX_SIDE = 6000
MIN_SIDE = 60
STATIC = Path(__file__).resolve().parent / 'static'
# Metal frames come from the built-in rare banners and badges, and light moves over them in the same way.
METALS = ('gold', 'silver', 'bronze')
FRAMES = {'gold': 'Gold', 'silver': 'Silver', 'bronze': 'Bronze', 'simple': 'Simple', 'own': 'Its own shape'}
RIBBONS = {'gold': '100', 'silver': '50', 'bronze': '25'}
BADGE_SIZE = (400, 400)
RARE_BANNER_SIZE = (1240, 500)
BANNER_SIZE = (1240, 420)
DEFAULTS = {'zoom': 100, 'x': 50, 'y': 50, 'background': '#fbf4e6'}
ZOOM = (10, 400)
COLOUR = re.compile(r'#[0-9a-fA-F]{6}')


@dataclass(frozen=True)
class Art:
    full: bytes
    small: bytes
    row: bytes | None   # Behind the student's name in the Hall of Fame list. Banners only.
    version: str        # Part of the picture's address, so a replaced picture is never shown from a cache.


def overlay_file(kind, frame):
    """Return the static file drawn on top of the picture, or None when the picture keeps its own shape."""
    if frame == 'own':
        return None
    if kind == 'banner' and frame in RIBBONS:
        return f'images/banners/{RIBBONS[frame]}-frame.webp'
    return f'images/rewards/{kind}-{frame}.webp'


def mask_file(kind, frame):
    return None if frame == 'own' else f'images/rewards/{kind}-{frame}-mask.webp'


@lru_cache(maxsize=32)
def _layer(name):
    with Image.open(STATIC / name) as image:
        return image.convert('RGBA')


def canvas_size(kind, frame):
    if kind == 'badge':
        return BADGE_SIZE
    return RARE_BANNER_SIZE if frame in METALS else BANNER_SIZE


def window(kind, frame):
    """Return the box the picture fills, as (left, top, right, bottom) in canvas pixels."""
    if frame == 'own':
        return (0, 0, *canvas_size(kind, frame))
    return _layer(mask_file(kind, frame)).getchannel('A').getbbox()


def read_picture(stream):
    """Decode a still PNG, JPG or WebP of a sensible size."""
    data = stream.read(MAX_BYTES + 1)
    if not data:
        raise ValueError('Choose a picture to upload.')
    if len(data) > MAX_BYTES:
        raise ValueError('The picture must be 10 MB or smaller.')
    try:
        with Image.open(BytesIO(data)) as image:
            if image.format not in {'PNG', 'JPEG', 'WEBP'}:
                raise ValueError('Use a PNG, JPG or WebP picture.')
            if max(image.size) > MAX_SIDE:
                raise ValueError(f'The picture must be no larger than {MAX_SIDE} pixels on each side.')
            if min(image.size) < MIN_SIDE:
                raise ValueError(f'The picture must be at least {MIN_SIDE} pixels on each side.')
            if getattr(image, 'n_frames', 1) != 1:
                raise ValueError('Use a still picture, not an animated one.')
            image.load()
            return ImageOps.exif_transpose(image).convert('RGBA')
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError('This picture could not be read. Choose another PNG, JPG or WebP file.') from error


def read_placement(values):
    """Read the zoom, position and background colour chosen on the upload page."""
    placement = {}
    for field, lowest, highest in (('zoom', *ZOOM), ('x', 0, 100), ('y', 0, 100)):
        try:
            number = float(values.get(field) or DEFAULTS[field])
        except ValueError:
            number = float('nan')
        if not lowest <= number <= highest:
            raise ValueError('Move the picture again, then save.')
        placement[field] = number
    placement['background'] = values.get('background') or DEFAULTS['background']
    if not COLOUR.fullmatch(placement['background']):
        raise ValueError('Choose a background colour.')
    return placement


def _place(picture, size, zoom, x, y, background):
    """Fill a box with the picture. At 100% it just covers the box.

    The position works like CSS background-position, which the preview on the upload page uses.
    """
    width, height = size
    scale = max(width / picture.width, height / picture.height) * zoom / 100
    wide, high = picture.width * scale, picture.height * scale
    left, top = (width - wide) * x / 100, (height - high) * y / 100
    box = Image.new('RGBA', size, background)
    shown = (max(0, left), max(0, top), min(width, left + wide), min(height, top + high))
    target = tuple(round(edge) for edge in shown)
    if target[2] > target[0] and target[3] > target[1]:
        source = tuple((edge - start) / scale for edge, start in zip(shown, (left, top) * 2))
        limit = (picture.width, picture.height) * 2
        source = tuple(min(max(edge, 0), most) for edge, most in zip(source, limit))
        part = picture.resize((target[2] - target[0], target[3] - target[1]), Image.Resampling.LANCZOS, box=source)
        box.alpha_composite(part, target[:2])
    return box


def _keep_shape(picture, kind):
    """Fit a picture that is already cut out, without its empty border. Ribbons start at the left edge."""
    edges = picture.getchannel('A').point(lambda alpha: 255 if alpha > 8 else 0).getbbox()
    if edges is None:
        raise ValueError('This picture is completely see-through. Choose another one.')
    picture = picture.crop(edges)
    size = BADGE_SIZE if kind == 'badge' else BANNER_SIZE
    room = (350, 350) if kind == 'badge' else size
    picture = ImageOps.contain(picture, room, Image.Resampling.LANCZOS)
    canvas = Image.new('RGBA', size)
    left = (size[0] - picture.width) // 2 if kind == 'badge' else 0
    canvas.alpha_composite(picture, (left, (size[1] - picture.height) // 2))
    return canvas


def _average(picture):
    """The picture's typical colour, ignoring see-through parts."""
    red, green, blue, alpha = picture.convert('RGBa').resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
    return tuple(min(255, round(part * 255 / alpha)) for part in (red, green, blue)) if alpha else (90, 74, 56)


def _webp(image, quality=88):
    output = BytesIO()
    # Slower methods save a few percent of the size and take seconds longer.
    image.save(output, 'WEBP', quality=quality, method=4)
    return output.getvalue()


def make(picture, kind, frame, *, zoom=100, x=50, y=50, background='#fbf4e6'):
    """Build every size Bookshelf shows, from one picture."""
    if kind not in ('badge', 'banner') or frame not in FRAMES:
        raise ValueError('Choose one of the frames.')
    if frame == 'own':
        canvas = _keep_shape(picture, kind)
        scene = canvas.crop(canvas.getbbox())
    else:
        mask = _layer(mask_file(kind, frame)).getchannel('A')
        edges = mask.getbbox()
        scene = _place(picture, (edges[2] - edges[0], edges[3] - edges[1]), zoom, x, y, background)
        canvas = Image.new('RGBA', mask.size)
        canvas.paste(scene, edges[:2], mask.crop(edges))
        canvas.alpha_composite(_layer(overlay_file(kind, frame)))
    row = None
    if kind == 'badge':
        small = canvas.resize((200, 200), Image.Resampling.LANCZOS)
    else:
        # Small banners of both heights share one shape, so they line up in lists.
        sheet = Image.new('RGBA', RARE_BANNER_SIZE)
        sheet.alpha_composite(canvas, (0, (RARE_BANNER_SIZE[1] - canvas.height) // 2))
        small = sheet.resize((400, 161), Image.Resampling.LANCZOS)
        flat = Image.new('RGBA', scene.size, _average(scene))
        flat.alpha_composite(scene)
        row = _webp(ImageOps.fit(flat.convert('RGB'), (520, 106), Image.Resampling.LANCZOS), quality=80)
    full = _webp(canvas)
    return Art(full, _webp(small), row, sha256(full).hexdigest()[:16])
