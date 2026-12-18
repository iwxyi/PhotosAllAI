"""Install the optional on-device person-masking model into the RAW environment."""
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.request import urlretrieve

URL = ('https://storage.googleapis.com/mediapipe-models/image_segmenter/'
       'selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite')
SHA256 = 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0'


def matches(path):
    if not path.is_file():
        return False
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() == SHA256


def main():
    subprocess.run([sys.executable, '-m', 'pip', 'install', 'ai-edge-litert==2.5.0'], check=True)
    folder = Path(sys.prefix) / 'models'
    folder.mkdir(exist_ok=True)
    model = folder / 'selfie-multiclass-v1.tflite'
    if not matches(model):
        with tempfile.TemporaryDirectory(dir=folder) as staging:
            downloaded = Path(staging) / model.name
            urlretrieve(URL, downloaded)
            if not matches(downloaded):
                raise RuntimeError('The downloaded model does not match the expected SHA-256.')
            downloaded.replace(model)
    print(f'Local person-masking model available at {model}')


if __name__ == '__main__':
    main()
