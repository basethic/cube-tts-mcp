"""Compare exact inference assets in the previous pinned npm archive and official model."""
import hashlib
import pathlib
import sys
import tarfile

archive_path, model_root = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
prefix = "package/kokoro-int8-en-v0_19/"
core = {"model.int8.onnx", "voices.bin", "tokens.txt"}

def digest(file):
    h = hashlib.sha256()
    for chunk in iter(lambda: file.read(1024 * 1024), b""):
        h.update(chunk)
    return h.hexdigest()

with tarfile.open(archive_path, "r:gz") as archive:
    old = {}
    for member in archive:
        if not member.isfile() or not member.name.startswith(prefix):
            continue
        rel = member.name[len(prefix):]
        if rel in core or rel.startswith("espeak-ng-data/"):
            with archive.extractfile(member) as f:
                old[rel] = digest(f)
new = {}
for path in model_root.rglob("*"):
    if path.is_file():
        rel = path.relative_to(model_root).as_posix()
        if rel in core or rel.startswith("espeak-ng-data/"):
            with path.open("rb") as f:
                new[rel] = digest(f)
if not core.issubset(old) or not core.issubset(new):
    raise SystemExit("Model comparison incomplete")
for name in sorted(core):
    print(f"{name}: {'IDENTICAL' if old[name] == new[name] else 'DIFFERENT'}")
differences = sorted(k for k in old.keys() | new.keys() if old.get(k) != new.get(k))
print(f"Compared {len(old)} original and {len(new)} upstream files; differences: {len(differences)}")
if differences:
    print("\n".join(differences[:20]))
    raise SystemExit("Model assets differ; review before claiming parity")
