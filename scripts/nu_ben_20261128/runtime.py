"""Start an immutable, loopback-only evaluation instance on beeawa-46."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess as sp
import sys
import time
from datetime import datetime, timezone
from urllib.request import ProxyHandler, build_opener
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / ".nu-ben-evidence/evaluation"
PG = Path("E:/NU_Local_Environment_20261014/runtime/PostgreSQL17/pgsql")
PY = Path("E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe")
DEPS = Path("E:/NU_ROSE_RELEASE_20261118/repo/frontend/rose-pulse-react")
DB = "nu_ben_eval_20261128_test"
HOST = "127.0.0.1"
FRONT = "http://127.0.0.1:8758"
API = "http://127.0.0.1:8759"
ADMIN = "nu_eval_init"
ROLE = "nu_eval_app"
HIDDEN = getattr(sp, "CREATE_NO_WINDOW", 0)
http = build_opener(ProxyHandler({}))


def now():
    return datetime.now(timezone.utc).isoformat()


def save(path, data):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def run(args, *, cwd=None, env=None, stdin=None):
    result = sp.run(args, cwd=cwd, env=env, input=stdin, capture_output=True, creationflags=HIDDEN)
    if result.returncode:
        # Never echo arguments, DB URLs, seed values or application bodies.
        detail = ""
        if Path(args[0]).name.lower() == "initdb.exe":
            detail = result.stderr.decode(errors="replace").replace((stdin or b"\0").decode().strip(),"[private]")[-1600:]
        raise RuntimeError(f"{Path(args[0]).name} {str(args[1])[:40]} exited {result.returncode} {detail}")
    return result.stdout


def get(url):
    with http.open(url, timeout=4) as response:
        return response.read()


def free_ports():
    for port in (5459, 8758, 8759):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            sock.bind((HOST, port))


def serve(sha):
    if len(sha) != 40 or not all(c in "0123456789abcdef" for c in sha):
        raise ValueError("Pass the full frozen commit SHA")
    if run(["git", "rev-parse", f"{sha}^{{commit}}"], cwd=ROOT).decode().strip() != sha:
        raise ValueError("Frozen commit unavailable")
    free_ports()
    OUT.mkdir(parents=True,exist_ok=True)
    ignore=OUT/".gitignore"
    if not ignore.exists():
        ignore.write_text("*\n",encoding="ascii")
    name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + secrets.token_hex(3)
    work = OUT / "runs" / name
    work.mkdir(parents=True)
    state = dict(source_sha=sha, run=name, started=now(), status="PREPARING",
                 supervisor_pid=os.getpid(), ports=dict(postgres=5459, api=8759, frontend=8758),
                 database=DB, steps=[])
    def mark(step):
        state["steps"].append(dict(step=step, at=now()))
        save(work / "runtime.json", state)
        save(OUT / "active.json", dict(run=name, source_sha=sha, state=state["status"]))
        print(step, flush=True)
    mark("ports available")
    children = []
    data = work / "pgdata"
    pg = PG / "bin"
    started = False
    try:
        # Git archive excludes local .env files, dependencies and other writers' changes.
        src = work / "source"
        archive = run(["git", "archive", "--format=zip", sha, "backend", "frontend", "scripts/demo_browser_e2e.cjs"], cwd=ROOT)
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            z.extractall(src)
        app = src / "frontend/rose-pulse-react"
        if (app / "package-lock.json").read_bytes().replace(b"\r\n", b"\n") != (DEPS / "package-lock.json").read_bytes().replace(b"\r\n", b"\n"):
            raise ValueError("Frontend dependency lock differs from installed release cache")
        # Copy dependencies so Vite's temporary files stay inside this run.
        shutil.copytree(DEPS / "node_modules", app / "node_modules")
        mark("frozen source and frontend dependencies ready")
        # Child services receive only basic OS variables and this instance's config.
        env = {k:v for k,v in os.environ.items() if k.upper() in {
            "SYSTEMROOT","WINDIR","COMSPEC","PATH","PATHEXT","TEMP","TMP","USERPROFILE",
            "APPDATA","LOCALAPPDATA","SYSTEMDRIVE","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS"}}
        admin_pw, app_pw, seed = (secrets.token_urlsafe(28) for _ in range(3))
        env.update(DATABASE_URL=f"postgresql://{ROLE}:{app_pw}@{HOST}:5459/{DB}", JWT_SECRET_KEY=secrets.token_urlsafe(48),
                   ENVIRONMENT="development", SEED_PASSWORD=seed, NU_DEMO_PROFILE="synthetic", NU_DEMO_NAMESPACE="ben_",
                   NU_DEMO_OWNER_IDS="01J00000000000000000000001", NU_NOTIFICATION_SCHEDULER="off",
                   STORAGE_PROVIDER="local", PRIVATE_UPLOAD_DIR=str(work/"attachments"), UPLOAD_DIR=str(work/"uploads"),
                   PYTHONTZPATH=str(PG/"share/timezone"), PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8",
                   VITE_DEMO_PROFILE="synthetic", VITE_DEMO_BUILD_SHA=sha)
        private = work / "private"
        private.mkdir()
        save(private/"fixtures.json", dict(app=app_pw,seed=seed))
        run(["node", app/"node_modules/vite/bin/vite.js","build"],cwd=app,env=env)
        mark("production React bundle built")
        pwfile = private / "init.pw"
        pwfile.write_text(admin_pw + "\n", encoding="ascii")
        try:
            run([pg/"initdb.exe","-D",data,"-U",ADMIN,"--auth=scram-sha-256",f"--pwfile={pwfile}","--encoding=UTF8","--no-locale"],env=env)
        finally:
            pwfile.unlink()
        # postgres inherits handles on Windows. Pipes here can keep communicate()
        # blocked after pg_ctl exits even though the server is already listening.
        sp.run([pg/"pg_ctl.exe","-D",data,"-l",work/"postgres.log","-o","-h 127.0.0.1 -p 5459","-w","start"],
               env=env, stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, check=True, creationflags=HIDDEN)
        started = True
        state["pg_pid"] = int((data/"postmaster.pid").read_text().splitlines()[0])
        admin = env | {"PGPASSWORD":admin_pw}
        psql = [pg/"psql.exe","-X","-qAt","-v","ON_ERROR_STOP=1","-h",HOST,"-p","5459","-U",ADMIN,"-d","postgres"]
        ident = run([*psql,"-c","select current_setting('data_directory'),version()"],env=admin).decode().strip().split("|")
        if Path(ident[0]).resolve() != data.resolve():
            raise RuntimeError("Cluster path mismatch")
        state.update(data_directory=ident[0],postgres_version=ident[1])
        run(psql,env=admin,stdin=(f"CREATE ROLE {ROLE} LOGIN PASSWORD '{app_pw}';\nCREATE DATABASE {DB} OWNER {ROLE};\n").encode())
        backend = src/"backend"
        run([PY,"-B","-m","scripts.dev_bootstrap","--acknowledge-development"],cwd=backend,env=env)
        for m in ("migrate_phase2","migrate_demo_journey","migrate_accounts","migrate_registration_groups"):
            run([PY,"-B","-m",f"scripts.{m}","--acknowledge-development","--database",DB],cwd=backend,env=env)
        run([PY,"-B",HERE/"seed.py"],cwd=backend,env=env)
        mark("dedicated PostgreSQL schema and synthetic fixtures ready")
        for key, args, cwd in [
            ("api",[PY,"-B","-m","uvicorn","src.main:app","--host",HOST,"--port","8759","--no-access-log"],backend),
            ("frontend",["node",HERE/"serve.mjs",src],work)
        ]:
            with (private/f"{key}.log").open("wb") as log:
                proc=sp.Popen(args,cwd=cwd,env=env,stdout=log,stderr=sp.STDOUT,creationflags=HIDDEN)
            children.append(proc)
            state[key]=dict(pid=proc.pid,argv=list(map(str,args)),cwd=str(cwd))
        for _ in range(50):
            if any(p.poll() is not None for p in children):
                raise RuntimeError("Service exited during startup")
            try:
                spec=get(API+"/openapi.json")
                options=json.loads(get(FRONT+"/api/v1/registration-options"))
                if not options or get(FRONT+"/")!=(app/"dist/index.html").read_bytes():
                    raise RuntimeError("Served build or database mismatch")
                break
            except OSError:
                time.sleep(.4)
        else:
            raise RuntimeError("Readiness timed out")
        state["openapi_sha256"]=hashlib.sha256(spec).hexdigest()
        state["served_sha256"]={}
        for file in [app/"dist/index.html",*(app/"dist/assets").glob("*.js")]:
            route=file.relative_to(app/"dist").as_posix()
            body=get(FRONT+"/"+route)
            if body!=file.read_bytes():
                raise RuntimeError("Served asset differs from build")
            state["served_sha256"][route]=hashlib.sha256(body).hexdigest()
        state["status"]="READY"
        mark("API, DB-backed proxy and served production assets verified")
        while not (work/"stop.request").exists():
            if any(p.poll() is not None for p in children):
                raise RuntimeError("Service exited")
            time.sleep(1)
        state["status"]="STOPPED"
    except BaseException as err:
        state["status"]="FAILED"
        state["failure"]=str(err)
        mark("runtime failure")
        raise
    finally:
        for p in reversed(children):
            if p.poll() is None:
                p.terminate()
                p.wait(timeout=10)
        if started:
            run([pg/"pg_ctl.exe","-D",data,"-m","fast","-w","stop"],env=env)
        mark("runtime closed")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sha")
    serve(parser.parse_args().sha)
