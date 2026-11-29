"""Verify the study assets inside the built APK after Android resource processing."""
import gzip
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
apk = root / "mobile/android/app/build/outputs/apk/hosted/app-hosted.apk"
with ZipFile(apk) as package:
    assert package.getinfo("assets/world.bin").file_size > 0
    assert package.read("assets/cityCountries.json") == (root / "src/cityCountries.json").read_bytes()
    # Android decompresses .gz assets and strips that suffix during packaging.
    assert package.read("assets/relief.i16") == gzip.decompress((root / "public/data/relief.i16.gz").read_bytes())
    for folder, pattern in [("public/flags", "*.svg"), ("public/data/terrain", "*.webp")]:
        source = root / folder
        for file in source.rglob(pattern):
            asset = f"assets/{source.name}/{file.relative_to(source).as_posix()}"
            if package.read(asset) != file.read_bytes():
                raise ValueError(f"Packaged asset differs from source: {asset}")
print("Android study assets verified")

