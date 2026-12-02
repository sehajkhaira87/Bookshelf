"""Prepare one contributed PDF or a bounded batch of document photos."""

from contextlib import closing, contextmanager
from os import SEEK_END
from pathlib import Path
from tempfile import TemporaryFile

from PIL import Image, ImageOps
from werkzeug.utils import secure_filename


MAX_CONTRIBUTION_PHOTOS = 12
MAX_PHOTO_PIXELS = 25_000_000
MAX_PHOTO_EDGE = 2200
PHOTO_QUALITY = 85
PHOTO_FORMATS = {'.jpg': 'JPEG', '.jpeg': 'JPEG', '.png': 'PNG', '.webp': 'WEBP'}


class ContributionUploadError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _prepare_photo(stream, image_format):
    try:
        with Image.open(stream, formats=[image_format]) as image:
            if image.width * image.height > MAX_PHOTO_PIXELS:
                raise ContributionUploadError('Each photo must be 25 megapixels or smaller.', 413)
            if getattr(image, 'is_animated', False):
                raise ContributionUploadError('Upload still photos so each file becomes one document page.')

            image.thumbnail((MAX_PHOTO_EDGE, MAX_PHOTO_EDGE), Image.Resampling.LANCZOS)
            ImageOps.exif_transpose(image, in_place=True)
            if image.mode in ('RGBA', 'LA', 'PA') or 'transparency' in image.info:
                with closing(image.convert('RGBA')) as transparent:
                    with closing(transparent.getchannel('A')) as alpha:
                        result = Image.new('RGB', transparent.size, 'white')
                        result.paste(transparent, mask=alpha)
            else:
                result = image.convert('RGB')
            result.info.clear()
            return result
    except Image.DecompressionBombError as error:
        raise ContributionUploadError('Each photo must be 25 megapixels or smaller.', 413) from error
    except (OSError, ValueError, EOFError, SyntaxError) as error:
        raise ContributionUploadError('A photo could not be read. Choose valid JPG, PNG, or WEBP photos.') from error


@contextmanager
def prepare_contribution_upload(files, max_bytes):
    """Yield a seekable stream with the filename and size actually stored."""
    if not files:
        raise ContributionUploadError('Choose one PDF or one or more photos to contribute.')
    if len(files) > MAX_CONTRIBUTION_PHOTOS:
        raise ContributionUploadError(f'Choose at most {MAX_CONTRIBUTION_PHOTOS} photos per contribution.')

    total_size = 0
    inputs = []
    for file in files:
        filename = secure_filename(file.filename or '')
        extension = Path(filename).suffix.lower()
        if len(filename) > 500 or (extension != '.pdf' and extension not in PHOTO_FORMATS):
            raise ContributionUploadError('Choose a PDF or JPG, PNG, or WEBP photos with valid filenames.')
        stream = file.stream
        stream.seek(0, SEEK_END)
        size = stream.tell()
        stream.seek(0)
        if size <= 0:
            raise ContributionUploadError('A selected file is empty.')
        total_size += size
        if total_size > max_bytes:
            raise ContributionUploadError('Selected files must total 50 MB or less.', 413)
        inputs.append((stream, filename, extension))

    first_stream, first_filename, _ = inputs[0]
    if any(extension == '.pdf' for _, _, extension in inputs):
        if len(inputs) > 1:
            raise ContributionUploadError('Choose one PDF by itself or select only photos to combine into a PDF.')
        if b'%PDF-' not in first_stream.read(1024):
            raise ContributionUploadError('The file contents do not match the selected file type.')
        first_stream.seek(0)
        yield first_stream, first_filename, total_size
        return

    multiple = len(inputs) > 1
    filename = Path(first_filename).stem + ('.pdf' if multiple else '.jpg')
    with TemporaryFile(mode='w+b') as output:
        for index, (stream, _, extension) in enumerate(inputs):
            with closing(_prepare_photo(stream, PHOTO_FORMATS[extension])) as photo:
                if multiple:
                    # Append on disk so concurrent uploads do not keep all decoded pages in memory.
                    photo.save(output, 'PDF', append=index > 0, quality=PHOTO_QUALITY,
                               optimize=True, resolution=200, title='')
                else:
                    photo.save(output, 'JPEG', quality=PHOTO_QUALITY, optimize=True)
            if output.tell() > max_bytes:
                raise ContributionUploadError('The processed file is too large. Select fewer or smaller photos.', 413)
        size = output.tell()
        output.seek(0)
        yield output, filename, size
