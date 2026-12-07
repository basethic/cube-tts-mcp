"""Check all reachable Git blobs without printing potential secret/host values."""
import pathlib
import re
import subprocess

def git(*args):
    return subprocess.check_output(["git", *args])

# Source may credit Cube.bg, but it must not embed private instance endpoints.
host = re.compile(rb"https?://[a-zA-Z0-9._-]+\.cube\.bg(?=[/:?#\s\"'`]|$)", re.I)
credential_url = re.compile(rb"https?://[^\s/@:]+:[^\s/@]+@[^\s/]+", re.I)
forbidden_roots = {"node_modules", "models", "var", "output", "jobs"}
forbidden_suffix = {".onnx", ".wav", ".pem", ".key", ".p12", ".pfx", ".bin"}
objects = {}
for row in git("rev-list", "--objects", "--all").splitlines():
    sha, _, name = row.partition(b" ")
    if name:
        objects[sha.decode()] = name.decode("utf-8", "replace")
issues = []
checked = 0
for sha, name in objects.items():
    if git("cat-file", "-t", sha).strip() != b"blob":
        continue
    path = pathlib.PurePosixPath(name)
    if path.parts[0] in forbidden_roots or path.suffix.lower() in forbidden_suffix or (
        path.name.startswith(".env") and path.name != ".env.example"
    ):
        issues.append((name, "forbidden runtime/credential artifact"))
        continue
    size = int(git("cat-file", "-s", sha))
    if size > 2 * 1024 * 1024:
        issues.append((name, "unexpected large source blob"))
        continue
    raw = git("cat-file", "-p", sha)
    checked += 1
    if host.search(raw):
        issues.append((name, "Cube.bg subdomain URL"))
    if credential_url.search(raw):
        issues.append((name, "credential-bearing URL"))
print(f"Scanned {checked} reachable blobs; {len(issues)} scope findings")
for name, reason in issues:
    print(f"{reason}: {name}")
if issues:
    raise SystemExit(1)
