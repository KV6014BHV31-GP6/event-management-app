"""Read back the frozen source, served build and existing failed-attempt SQL state."""
import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import zipfile

import asyncpg
from runtime import API, DB, FRONT, HOST, ROLE, get


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(data):
    return hashlib.sha256(data).hexdigest()


async def sql_receipts(state, work, attempts):
    password = read(work / "private/fixtures.json")["app"]
    conn = await asyncpg.connect(host=HOST, port=5459, database=DB, user=ROLE, password=password)
    try:
        async with conn.transaction(readonly=True):
            state["db"] = dict(await conn.fetchrow("SELECT current_database() db, current_user AS role, inet_server_port() port, version() version"))
            assert state["db"]["db"] == DB and state["db"]["role"] == ROLE and state["db"]["port"] == 5459
            for file in sorted(attempts.glob("*/result.json")):
                result = read(file)
                if result.get("status") not in ("FAILED","OBSERVED"):
                    continue
                for obs in result["observations"]:
                    if obs["method"] != "new published synthetic event":
                        continue
                    event=obs["event"]
                    data={}
                    for table,column in (("registrations","id"),("phase2_sync_batches","batch_id"),("phase2_sync_submissions","client_submission_id"),("phase2_offline_documents","operation_id")):
                        data[table]=[r[0] for r in await conn.fetch(f"SELECT a.{column} FROM {table} a JOIN events e ON e.id=a.event_id WHERE e.public_id=$1 ORDER BY 1",event)]
                    state["failed_attempt_sql"].append(dict(attempt=file.parent.name,event=event,readback=data))
    finally:
        await conn.close()


def verify(args):
    target=args.runtime_root/".nu-ben-evidence/evaluation"
    active=read(target/"active.json")
    assert active["state"]=="READY" and active["source_sha"]==args.sha
    work=target/"runs"/active["run"]
    info=read(work/"runtime.json")
    assert info["source_sha"]==args.sha and info["status"]=="READY"
    archive=subprocess.check_output(["git","archive","--format=zip",args.sha,"backend","frontend","scripts/demo_browser_e2e.cjs"])
    members={}
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        for f in z.infolist():
            if not f.is_dir():
                digest=sha(z.read(f))
                assert digest==sha((work/"source"/f.filename).read_bytes()),f.filename
                members[f.filename]=digest
    dist=work/"source/frontend/rose-pulse-react/dist"
    manifest=json.loads(re.search(r"const SHELL = (\[.*?\]);",(dist/"sw.js").read_text(encoding="utf-8")).group(1))
    served={}
    for route in sorted(set(manifest+["/sw.js"])):
        raw=get(FRONT+route)
        served[route]=sha(raw)
        assert served[route]==sha((dist/route.lstrip("/")).read_bytes())
    assert all(served["/"+key]==digest for key,digest in info["served_sha256"].items())
    assert args.sha.encode() in get(FRONT+next(r for r in manifest if r.startswith("/assets/index-") and r.endswith(".js")))
    spec=sha(get(API+"/openapi.json"))
    assert spec==info["openapi_sha256"]
    ports=subprocess.check_output(["netstat","-ano","-p","tcp"],text=True)
    listeners={str(port):int(re.search(rf"TCP\s+127\.0\.0\.1:{port}\s+0\.0\.0\.0:0\s+\S+\s+(\d+)",ports)[1]) for port in (5459,8758,8759)}
    assert listeners["5459"]==info["pg_pid"] and listeners["8758"]==info["frontend"]["pid"]
    listener=listeners["8759"]
    query=f"Get-CimInstance Win32_Process -Filter 'ProcessId = {listener}' | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress"
    lineage=json.loads(subprocess.check_output(["powershell","-NoProfile","-Command",query],text=True))
    assert lineage["ProcessId"]==listener and info["api"]["pid"] in (listener,lineage["ParentProcessId"])
    state=dict(active=active,utc=datetime.now(timezone.utc).isoformat(),source_sha=args.sha,archive_files=members,
               served=served,openapi_sha256=spec,listeners=listeners,api_launcher=info["api"]["pid"],api_process=lineage,failed_attempt_sql=[])
    asyncio.run(sql_receipts(state,work,args.evidence/active["run"]))
    dest=args.evidence/("runtime-"+datetime.now(timezone.utc).strftime("%H%M%S%f")+".json")
    dest.write_text(json.dumps(state,indent=2),encoding="utf-8")
    print(dest, len(members),"source files;",len(served),"HTTP hashes")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("sha")
    p.add_argument("--runtime-root",type=Path,required=True)
    p.add_argument("--evidence",type=Path,required=True)
    verify(p.parse_args())
