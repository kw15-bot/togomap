import base64, gzip, hashlib, hmac, io, json, os, subprocess, sys, tarfile
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

S = bytes.fromhex("5f0c2b9e71d43a86e2b1c07d9a4f3e58")
N = 300000
B, W, L = "c.enc", "_s", "_l"


def k():
    v = os.environ.get("K1", "").strip()
    if not v:
        f = os.environ.get("K1_FILE", "")
        v = Path(f).read_text(encoding="utf-8").splitlines()[0].strip() if f and Path(f).exists() else ""
    if not v:
        sys.exit(1)
    return v


def dk(key):
    return hashlib.pbkdf2_hmac("sha256", key.encode("utf-8"), S, N, 64)


def dec(data, key):
    box = json.loads(data)
    a = AESGCM(dk(key)[:32])
    out = b""
    for c in box["chunks"]:
        raw = base64.b64decode(c)
        out += gzip.decompress(a.decrypt(raw[:12], raw[12:], None))
    return out


def enc(data, key):
    d = dk(key)
    gz = gzip.compress(data, compresslevel=9, mtime=0)
    iv = hmac.new(d[32:], gz, hashlib.sha256).digest()[:12]
    ct = AESGCM(d[:32]).encrypt(iv, gz, None)
    return json.dumps({"v": 2, "kdf": "PBKDF2-SHA256", "iter": N, "salt": base64.b64encode(S).decode(),
                       "chunks": [base64.b64encode(iv + ct).decode()]}, separators=(",", ":")).encode()


def unpack(key):
    with tarfile.open(fileobj=io.BytesIO(dec(Path(B).read_bytes(), key)), mode="r:gz") as t:
        t.extractall(W, filter="data")


def pack(key):
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz, tarfile.open(fileobj=gz, mode="w") as t:
        for p in sorted(x for x in Path(W).rglob("*") if x.is_file() and "__pycache__" not in x.parts):
            info = t.gettarinfo(str(p), arcname=p.relative_to(W).as_posix())
            info.mtime, info.uid, info.gid, info.uname, info.gname, info.mode = 0, 0, 0, "", "", 0o644
            with open(p, "rb") as f:
                t.addfile(info, f)
    data = enc(buf.getvalue(), key)
    if not (Path(B).exists() and Path(B).read_bytes() == data):
        Path(B).write_bytes(data)


def main():
    a = sys.argv[1:] or ["a"]
    key = k()
    if a[0] == "pack":
        return pack(key)
    unpack(key)
    if a[0] == "unpack":
        return
    conf = json.loads(Path(W, "jobs.json").read_text(encoding="utf-8"))
    jobs = conf[a[0]]
    arg = a[1] if len(a) > 1 and a[1] else None
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    for name, src in conf.get("env", {}).items():
        env[name] = os.environ.get(src, "")
    env.pop("K1", None)
    env.pop("K2", None)
    for c in (["git", "config", "user.name", "github-actions[bot]"],
              ["git", "config", "user.email", "github-actions[bot]@users.noreply.github.com"]):
        subprocess.run(c, check=True)
    rc = 0
    with open(L + ".txt", "wb") as log:
        for cmd in jobs:
            cmd = [(arg or x.split(":", 1)[1][:-1]) if x.startswith("{arg:") else x for x in cmd]
            rc = subprocess.run(cmd, env=env, stdout=log, stderr=subprocess.STDOUT).returncode
            if rc:
                break
    Path(L + ".enc").write_bytes(enc(Path(L + ".txt").read_bytes(), key))
    Path(L + ".txt").unlink()
    sys.exit(rc)


if __name__ == "__main__":
    main()
