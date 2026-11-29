#!/usr/bin/env python3
import json
from hashlib import file_digest
from io import BytesIO
from pathlib import Path
from shutil import copyfile, copyfileobj
from subprocess import run
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
MOONO_VERSION = "0.3.0"
VSCODIUM_VERSION = "1.143.17232"
VSCODIUM_SHA256 = "a1090868af8ac0ac04c22d79fdd02246fa115a78daf38a741d8db06df1753c1d"
SOURCE_NAME = f"VSCodium-win32-x64-{VSCODIUM_VERSION}.zip"
SOURCE_URL = f"https://github.com/VSCodium/vscodium/releases/download/{VSCODIUM_VERSION}/{SOURCE_NAME}"
WSL_EXTENSION_VERSION = "0.0.5"
WSL_EXTENSION_SHA256 = "f1025d8a2cf7a2e9b2876bf11d7c97180e597f90a722722c22a94c0d5975a355"
WSL_EXTENSION_NAME = f"jeanp413.open-remote-wsl-{WSL_EXTENSION_VERSION}.vsix"
WSL_EXTENSION_URL = (
    f"https://open-vsx.org/api/jeanp413/open-remote-wsl/{WSL_EXTENSION_VERSION}/file/{WSL_EXTENSION_NAME}"
)
OUTPUT_NAME = f"Moono-Editor-v{MOONO_VERSION}-win-x64.zip"


def sha256(path: Path) -> str:
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def fetch_asset(name: str, url: str, expected_sha256: str) -> Path:
    cache = ROOT / ".build"
    cache.mkdir(exist_ok=True)
    source = cache / name
    if source.is_file() and sha256(source) == expected_sha256:
        return source

    print(f"Downloading {name}", flush=True)
    with TemporaryDirectory(dir=cache) as directory:
        download = Path(directory) / name
        with urlopen(url, timeout=60) as response, download.open("wb") as file:
            copyfileobj(response, file, length=1024 * 1024)
        if sha256(download) != expected_sha256:
            raise ValueError(f"SHA-256 mismatch for {name}")
        download.replace(source)
    return source


def portable_vsix(source: Path) -> bytes:
    contents = BytesIO()
    with ZipFile(source) as package, ZipFile(contents, "w") as normalized:
        for name in sorted(package.namelist()):
            normalized.writestr(ZipInfo(name), package.read(name), ZIP_DEFLATED)
    return contents.getvalue()


def build() -> Path:
    run(["npm", "run", "build:bridge"], cwd=ROOT, check=True)
    source = fetch_asset(SOURCE_NAME, SOURCE_URL, VSCODIUM_SHA256)
    wsl_source = fetch_asset(WSL_EXTENSION_NAME, WSL_EXTENSION_URL, WSL_EXTENSION_SHA256)
    output_directory = ROOT / "dist"
    output_directory.mkdir(exist_ok=True)
    output = output_directory / OUTPUT_NAME
    profile = ROOT / "packaging" / "windows"
    extension = "resources/app/extensions/moono-workspace-startup"
    additions = {
        "data/user-data/User/settings.json": (profile / "settings.json").read_bytes(),
        f"{extension}/package.json": (profile / "startup" / "package.json").read_bytes(),
        f"{extension}/extension.js": (profile / "startup" / "extension.js").read_bytes(),
        "Moono-Editor-LICENSE.txt": (ROOT / "LICENSE").read_bytes(),
        "Moono-Codex/moono-editor-bridge.vsix": portable_vsix(ROOT / ".build" / "moono-editor-bridge.vsix"),
        "Moono-Codex/README.md": (ROOT / "packaging" / "codex-bridge" / "README.md").read_bytes(),
    }
    wsl_extension = "resources/app/extensions/jeanp413.open-remote-wsl"
    with ZipFile(wsl_source) as bundle:
        for member in bundle.infolist():
            if not member.is_dir() and member.filename.startswith("extension/"):
                path = member.filename.removeprefix("extension/")
                additions[f"{wsl_extension}/{path}"] = bundle.read(member)

    # Register the WSL tree without depending on the Remote Explorer view API.
    manifest_path = f"{wsl_extension}/package.json"
    manifest = json.loads(additions[manifest_path])
    views = manifest["contributes"]["views"]
    wsl_targets, = views.pop("remote")
    views["explorer"] = [{
        "id": wsl_targets["id"],
        "name": wsl_targets["name"],
        "when": wsl_targets["when"],
        "visibility": "hidden",
    }]
    manifest["enabledApiProposals"].remove("contribViewsRemote")
    additions[manifest_path] = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")

    with TemporaryDirectory(dir=output_directory) as directory:
        candidate = Path(directory) / OUTPUT_NAME
        copyfile(source, candidate)
        with ZipFile(candidate, "a") as archive:
            original = set(archive.namelist())
            if not {"VSCodium.exe", "resources/app/product.json"} <= original:
                raise ValueError("Unexpected VSCodium ZIP layout")
            if original.intersection(additions):
                raise ValueError("Moono Editor files overlap the upstream archive")
            for member, contents in additions.items():
                archive.writestr(ZipInfo(member), contents, ZIP_DEFLATED)
        candidate.replace(output)
    return output


if __name__ == "__main__":
    archive = build()
    print(archive)
    print(f"SHA-256 {sha256(archive)}")
