#!/usr/bin/env bash
# Install the exact upstream archive verified in the v0.5.8 release-candidate review.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
name=kokoro-int8-en-v0_19
expected="c9f0dd393615805b0bab050c340834d5e684e732aec91c0e860cd30e982c08bd"
if [[ "$#" -ne 0 ]]; then
  echo "Usage: bash scripts/install-model.sh (fixed verified SHA-256)" >&2
  exit 2
fi
target="${CUBE_TTS_MODEL_DIR:-$root/models/$name}"
if [[ -e "$target" ]]; then
  echo "Refusing to overwrite an existing model directory: $target" >&2
  exit 2
fi
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
curl --proto '=https' --tlsv1.2 --fail --location --retry 3 --max-time 240 --max-filesize 314572800 \
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$name.tar.bz2" -o "$temp/model.tar.bz2"
printf '%s  %s\n' "$expected" "$temp/model.tar.bz2" | sha256sum -c -
python3 - "$temp" "$name" <<'PY'
import pathlib, sys, tarfile
root, name = pathlib.Path(sys.argv[1]), sys.argv[2]
with tarfile.open(root / "model.tar.bz2", "r:bz2") as archive:
    members = archive.getmembers()
    if any(pathlib.PurePosixPath(m.name).parts[:1] != (name,) for m in members):
        raise SystemExit("Unexpected model archive root")
    if sum(m.size for m in members) > 400 * 1024 * 1024:
        raise SystemExit("Unexpected model archive size")
    archive.extractall(root / "extracted", filter="data")
for filename in ("model.int8.onnx", "voices.bin", "tokens.txt", "LICENSE"):
    if not (root / "extracted" / name / filename).is_file():
        raise SystemExit(f"Missing model file: {filename}")
if not (root / "extracted" / name / "espeak-ng-data").is_dir():
    raise SystemExit("Missing eSpeak NG data")
PY
mkdir -p "$(dirname "$target")"
mv --no-clobber "$temp/extracted/$name" "$target"
test -f "$target/model.int8.onnx"
printf '%s\n' "$expected" > "$target/UPSTREAM-ARCHIVE-SHA256"
echo "Installed local model at $target. Retain the upstream license and see THIRD-PARTY-NOTICES.md."
