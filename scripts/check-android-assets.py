"""Verify the study assets inside the built APK after Android resource processing."""
import gzip
import json
import sqlite3
import tempfile
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
apk = root / "mobile/android/app/build/outputs/apk/hosted/app-hosted.apk"
with ZipFile(apk) as package:
    assert package.getinfo("assets/study.js").file_size > 0
    assert json.loads(package.read("assets/labels.json"))["ratings"] == ["Again", "Hard", "Good", "Easy"]
    assert json.loads(package.read("assets/terrain.json"))["tiles"]["nz"]["minZoom"] == 5
    steps = json.loads(package.read("assets/migrations.json"))
    with tempfile.TemporaryDirectory() as work:
        db_file = Path(work) / "collection.db"
        db_file.write_bytes(package.read("assets/collection.db"))
        places_file = Path(work) / "places.db"
        places_file.write_bytes(package.read("assets/places.db"))
        db = sqlite3.connect(db_file)
        try:
            db.execute("ATTACH DATABASE ? AS catalog", (str(places_file),))
            assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert db.execute("PRAGMA catalog.integrity_check").fetchone() == ("ok",)
            assert db.execute("PRAGMA user_version").fetchone() == (len(steps),)
            revision = package.read("assets/places.revision").decode()
            assert db.execute("SELECT value FROM catalog.meta WHERE key='revision'").fetchone() == (revision,)
            # A new collection reads every default place from the catalog.
            assert db.execute("SELECT count(*) FROM account_places WHERE data IS NOT NULL").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM account_places").fetchone() == db.execute(
                "SELECT count(*) FROM catalog.places WHERE seed=1").fetchone()
            for table in ("reviews", "study_attempts", "study_checks"):
                assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM cards WHERE version<>0 OR reps<>0 OR suspended<>0").fetchone() == (0,)
            settings = json.loads(db.execute("SELECT data FROM settings WHERE id=1").fetchone()[0])
            assert (settings["newPerDay"], settings["reviewsPerDay"], settings["kinds"]) == (15, 150, ["country"])
        finally:
            db.close()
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

bundle = root / "mobile/android/app/build/outputs/bundle/release/app-release.aab"
with ZipFile(bundle) as package:
    libraries = [name.removeprefix("base/lib/") for name in package.namelist()
                 if name.startswith("base/lib/") and name.endswith(".so")]
    assert libraries, "No native libraries in the Play bundle"
    for lib in libraries:
        symbols = package.read(f"BUNDLE-METADATA/com.android.tools.build.debugsymbols/{lib}.sym")
        assert symbols.startswith(b"\x7fELF") and b".symtab\0" in symbols, f"Missing symbol table for {lib}"
print(f"Verified crash symbols for {len(libraries)} native libraries in the Play bundle")

