"""Launch one bounded, isolated Blender process. Every attempt has its own directory."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import time

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--blender", required=True, type=Path)
    p.add_argument("--runtime", required=True, type=Path)
    p.add_argument("--assets", type=Path)
    p.add_argument("--attempt", required=True, type=Path)
    p.add_argument("--scene", type=Path)
    p.add_argument("--threads", type=int, default=2)
    p.add_argument("action", choices=["actor", "build", "render", "render_eevee", "inspect"])
    p.add_argument("args", nargs=argparse.REMAINDER)
    a = p.parse_args()
    if a.threads < 1:
        p.error("Use at least one thread")
    if (a.action == "actor") == bool(a.scene):
        p.error("Only actor starts without --scene")
    attempt = a.attempt.resolve()
    attempt.mkdir(parents=True, exist_ok=False)
    env = {k:v for k,v in os.environ.items() if not k.startswith("BLENDER_USER_")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    for key in ["RESOURCES", "CONFIG", "SCRIPTS", "DATAFILES", "EXTENSIONS"]:
        path = attempt / "user" / key.lower()
        path.mkdir(parents=True)
        env["BLENDER_USER_" + key] = str(path)
    script = Path(__file__).resolve().with_name(("contacts" if a.action == "inspect" else a.action) + ".py")
    cmd = [str(a.blender.resolve()), "-b", "--factory-startup", "-t", str(a.threads)]
    if a.scene:
        cmd.append(str(a.scene.resolve(strict=True)))
    cmd += ["--python-exit-code", "3", "--python-expr", "import sys; sys.dont_write_bytecode = True",
            "--python", str(script), "--", "--out", str(attempt)]
    if a.action == "actor":
        cmd += ["--runtime", str(a.runtime.resolve()), "--assets", str((a.assets or a.runtime/"assets").resolve())]
    cmd += a.args
    receipt = {"command": cmd, "host": os.environ.get("COMPUTERNAME") or os.uname().nodename,
               "started": datetime.datetime.now(datetime.timezone.utc).isoformat(), "status": "STARTING"}
    job = attempt / "job.json"
    def record():
        tmp = job.with_suffix(".tmp")
        tmp.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
        tmp.replace(job)
    record()
    start = time.monotonic()
    try:
        with (attempt/"blender.log").open("x", encoding="utf-8") as log:
            proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, env=env, stdin=subprocess.DEVNULL)
            receipt.update(pid=proc.pid, status="RUNNING")
            record()
            code = proc.wait()
            receipt.update(exit_code=code, status="EXITED" if code == 0 else "FAILED")
    except Exception as error:
        receipt.update(status="FAILED", error=repr(error))
        raise
    finally:
        receipt["seconds"] = time.monotonic()-start
        record()
    raise SystemExit(code)

if __name__ == "__main__":
    main()
