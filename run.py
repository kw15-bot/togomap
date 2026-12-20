import base64, gzip, hashlib, hmac, io, json, os, subprocess, sys, tarfile, unicodedata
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


def keep_log(name, data):
    """失敗したときの暗号化ログを l ブランチに置く(ジョブごとに最新の1つ)。"""
    g = lambda *c, i=None: subprocess.run(["git", *c], input=i, capture_output=True)
    for _ in range(3):
        g("fetch", "-q", "origin", "+l:refs/l")
        has = g("rev-parse", "-q", "--verify", "refs/l").returncode == 0
        blob = g("hash-object", "-w", "--stdin", i=data).stdout.decode().strip()
        rows = [r for r in (g("ls-tree", "refs/l").stdout.decode().splitlines() if has else [])
                if r.split("\t", 1)[1] != name]
        rows.append(f"100644 blob {blob}\t{name}")
        tree = g("mktree", i=("\n".join(rows) + "\n").encode()).stdout.decode().strip()
        c = g("commit-tree", tree, *(["-p", "refs/l"] if has else []), "-m", "x").stdout.decode().strip()
        if g("push", "-q", "origin", f"{c}:refs/heads/l").returncode == 0:
            return


def main():
    a = sys.argv[1:] or ["a"]
    key = k()
    if a[0] == "pack":
        return pack(key)
    unpack(key)
    if a[0] == "unpack":
        return
    conf = json.loads(Path(W, "jobs.json").read_text(encoding="utf-8"))
    if a[0] in ("a", "name"):   # 入力 "名前 引数" / 空なら a / 予定(cron)なら表から
        v = unicodedata.normalize("NFKC", a[1] if len(a) > 1 else "").strip() or conf.get("cron", {}).get(os.environ.get("C", ""), "a")
        name, _, arg = v.partition(" ")
        if a[0] == "name":
            return print(name if name in conf else "x")
    else:
        name, arg = a[0], (a[1] if len(a) > 1 else "")
    job = conf[name]
    if isinstance(job, list):
        job = {"env": conf.get("env", {}), "run": job}
    env = {x: y for x, y in os.environ.items() if not (x[:1] == "K" and x[1:].isdigit())}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["CACHE_DIR"] = str(Path("_c").resolve())
    for n, src in job.get("env", {}).items():
        if os.environ.get(src, ""):
            env[n] = os.environ[src]
    for c in (["git", "config", "user.name", "github-actions[bot]"],
              ["git", "config", "user.email", "github-actions[bot]@users.noreply.github.com"]):
        subprocess.run(c, check=True)
    rc = 0
    with open(L + ".txt", "wb") as log:
        for cmd in job["run"]:
            cmd = [(arg or x.split(":", 1)[1][:-1]) if x.startswith("{arg:") else x for x in cmd]
            rc = subprocess.run(cmd, env=env, stdout=log, stderr=subprocess.STDOUT).returncode
            if rc:
                break
    Path(L + ".enc").write_bytes(enc(Path(L + ".txt").read_bytes(), key))
    Path(L + ".txt").unlink()
    if (rc or job.get("keep")) and os.environ.get("GITHUB_ACTIONS"):   # keep: 成功しても暗号化ログを残す
        keep_log(name, Path(L + ".enc").read_bytes())
    sys.exit(rc)


if __name__ == "__main__":
    main()
