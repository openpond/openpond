"""Run python3 scripts/netron/bundle.py after installing workspace dependencies.

Review the upstream message reader, Host hooks, worker and MIT notice on upgrades.
Only the browser renderer is shipped. No package download occurs at app runtime.
"""
import hashlib
import io
from pathlib import Path
import re
import subprocess
import tempfile
import urllib.request
import zipfile

here = Path(__file__).resolve().parent
root = here.parents[1]
out = root / "apps/web/public/netron"
url = "https://files.pythonhosted.org/packages/ff/10/0497cc8dc32e2a614c5a4a102092398b0bc6605a5305c6ebb66e51964f71/netron-9.3.9-py3-none-any.whl"
digest = "ee0ae8bd8e0c708fc756e76d1f8047de2b96aa44adbb7d7859f4c7d543e95090"
data = urllib.request.urlopen(url, timeout=60).read()
if hashlib.sha256(data).hexdigest() != digest:
    raise ValueError("Unexpected Netron distribution")
esbuild = root / "packages/sdk/node_modules/.bin/esbuild"
with tempfile.TemporaryDirectory(dir=here) as work, zipfile.ZipFile(io.BytesIO(data)) as wheel:
    src = Path(work)
    for name in wheel.namelist():
        if re.fullmatch(r"netron/[\w-]+\.js", name):
            (src / Path(name).name).write_bytes(wheel.read(name))
    (src / "host.js").write_bytes((here / "host.js").read_bytes())
    for entry, dest in [("worker.js", src / "layout.txt"), ("host.js", out / "viewer.js")]:
        subprocess.run([esbuild, entry, "--bundle", "--minify", "--format=iife", "--platform=browser",
                        "--external:fs", "--external:zlib", "--external:worker_threads", "--external:node:*", "--legal-comments=inline",
                        "--outfile=" + str(dest)], cwd=src, check=True)
    html = wheel.read("netron/index.html").decode()
    css = wheel.read("netron/grapher.css").decode() + "\n" + (here / "inspector.css").read_text()
    # The parent loads this as srcdoc with sandbox=allow-scripts. Its own CSP
    # continues to apply. Replace the origin placeholder with the app origin.
    policy = "default-src 'none'; script-src APP_ORIGIN/netron/viewer.js; style-src 'unsafe-inline'; worker-src blob:; img-src data: blob:; form-action 'none'; base-uri 'none'"
    html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', '<meta http-equiv="Content-Security-Policy" content="'+policy+'">', html)
    html = re.sub(r'<link [^>]+>', '', html)
    html = html.replace('<script type="text/javascript" src="index.js"></script>', '<style>'+css+'</style><script defer src="/netron/viewer.js?inspector=1"></script>')
    (out / "frame.txt").write_text(re.sub(r"[ \t]+$", "", html, flags=re.MULTILINE))
