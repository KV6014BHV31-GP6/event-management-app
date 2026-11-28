"""Exercise normal product entry points against a verified local evaluation instance."""
import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import struct
import subprocess
import sys
import uuid
import zlib

import asyncpg
import requests
from runtime import API, DB, FRONT, HERE, HIDDEN, HOST, OUT, ROLE, get, now, save

OPS = "/api/v2/operations"


def uid():
    return str(uuid.uuid4())


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def doc(letter):
    # A readable, distinct A/B test card generated without external assets.
    glyph = {"A":["01110","10001","10001","11111","10001","10001","10001"],
             "B":["11110","10001","10001","11110","10001","10001","11110"]}[letter]
    def chunk(tag, data):
        return struct.pack(">I",len(data))+tag+data+struct.pack(">I",zlib.crc32(tag+data))
    w,h=240,180
    rows=bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            xx,yy=(x-70)//20,(y-20)//20
            filled=0<=xx<5 and 0<=yy<7 and glyph[yy][xx]=="1"
            rows.extend((21,61,80) if filled else (232,244,241))
    return (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))
            +chunk(b"IDAT",zlib.compress(rows))+chunk(b"IEND",b""))


class Evaluation:
    def __init__(self, sha, case, runtime_root=None, evidence=None):
        runtime_out=runtime_root/".nu-ben-evidence/evaluation" if runtime_root else OUT
        active=json.loads((runtime_out/"active.json").read_text())
        require(active["state"]=="READY" and active["source_sha"]==sha,"Active controller mismatch")
        self.work=runtime_out/"runs"/active["run"]
        state=json.loads((self.work/"runtime.json").read_text())
        require(state["status"]=="READY" and state["source_sha"]==sha,"Runtime SHA/readiness mismatch")
        self.secret=json.loads((self.work/"private/fixtures.json").read_text())
        self.attempts=evidence/active["run"] if evidence else self.work
        self.root=self.attempts/(case+"-"+secrets.token_hex(4))
        self.root.mkdir(parents=True)
        self.browser_env={**os.environ,"NU_EVAL_RUN":str(self.work)}
        self.http=requests.Session()
        self.http.trust_env=False
        self.auth={}
        self.events={}
        listeners=subprocess.check_output(["netstat","-ano","-p","tcp"],text=True,creationflags=HIDDEN)
        pids={}
        for port in (5459,8758,8759):
            row=re.search(rf"TCP\s+127\.0\.0\.1:{port}\s+0\.0\.0\.0:0\s+\S+\s+(\d+)",listeners)
            require(row,f"Loopback listener missing on {port}")
            pids[str(port)]=int(row[1])
        require(pids["5459"]==state["pg_pid"] and pids["8758"]==state["frontend"]["pid"],"Listener identity differs")
        require(hashlib.sha256(get(API+"/openapi.json")).hexdigest()==state["openapi_sha256"],"OpenAPI differs")
        for file,digest in state["served_sha256"].items():
            require(hashlib.sha256(get(FRONT+"/"+file)).hexdigest()==digest,"Served bundle differs")
        identity=self.sql("select current_database() db, current_user as role, inet_server_port() port")
        require(identity==[dict(db=DB,role=ROLE,port=5459)],"Unexpected database")
        self.result=dict(start=now(),source_sha=sha,runtime=self.work.name,case=case,listeners=pids,
                         db_identity=identity[0],observations=[],complete_UAT=False)
        head=subprocess.check_output(["git","rev-parse","HEAD"],cwd=HERE,text=True).strip()
        dirty=subprocess.check_output(["git","status","--porcelain","--","."],cwd=HERE,text=True).strip()
        self.result.update(harness_commit=None if dirty else head,harness_checkout=head,harness_dirty=bool(dirty))
        self.result["harness_files_sha256"]={p.name:hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(HERE.iterdir()) if p.is_file() and p.suffix in (".py",".cjs",".heic")}
        self.result["command"]=[sys.executable,"-B",*sys.argv]
        self.note("fixture scope and runtime verified")
        for label in ("A","B"):
            (self.root/f"Sample-{label}.png").write_bytes(doc(label))

    def note(self, method, **facts):
        self.result["observations"].append(dict(at=now(),method=method,**facts))
        save(self.root/"result.json",self.result)

    def sql(self, query, *params):
        async def read():
            conn=await asyncpg.connect(host=HOST,port=5459,user=ROLE,password=self.secret["app"],database=DB)
            try:
                async with conn.transaction(readonly=True):
                    return [dict(r) for r in await conn.fetch(query,*params)]
            finally:
                await conn.close()
        return asyncio.run(read())

    def req(self,method,path,user=None,expected=200,**kwargs):
        headers={}
        if user:
            if user not in self.auth:
                name="demo_organizer" if user=="owner" else "ben_"+user
                login=self.req("POST","/api/v1/auth/login",json={"username":name,"password":self.secret["seed"]})
                self.auth[user]=login.json()["access_token"]
            headers["Authorization"]="Bearer "+self.auth[user]
        response=self.http.request(method,FRONT+path,headers=headers,allow_redirects=False,timeout=15,**kwargs)
        if expected is not None and response.status_code!=expected:
            raise AssertionError(f"{method} {path.split('?')[0]} returned {response.status_code}, expected {expected}")
        return response

    def op(self,path,user,data,version=None):
        body=dict(contract_version="rose.demo-journey.v1",operation_id=uid(),data=data)
        if version is not None:
            body["expected_version"]=version
        return self.req("POST",OPS+path,user,json=body).json()

    def event(self,label,places=1,leader=False,checkin_now=False):
        image=self.req("POST","/api/v2/files","owner",201,data={"purpose":"event_image"},
                       files={"file":("event.png",doc("A"),"image/png")}).json()["id"]
        t=datetime.now(timezone.utc)
        def ts(hours):
            return (t+timedelta(hours=hours)).isoformat()
        title=f"Evaluation {label} {self.root.name[-8:]}"
        create=self.op("/events","owner",dict(event=dict(title=title,overview="Fictional evaluation session.",
            location="Synthetic hall",start_time=ts(24),end_time=ts(27),online_quota=places,offline_quota=2,
            image_file_ids=[image]),timezone="Asia/Hong_Kong",registration_opens_at=ts(-4),registration_closes_at=ts(22),
            policy=dict(allocation_mode="separate_pools_offer",offer_minutes=30,walkin_pool="offline",
                        checkin_opens_at=ts(-1 if checkin_now else 23),checkin_closes_at=ts(28),reminder_hours=1,low_demand_ratio=.5)))
        event=create["resource_id"]
        published=self.op(f"/events/{event}/publish","owner",{},create["resource_version"])
        if leader:
            actor=self.req("GET","/api/v1/users/me","leader").json()
            assignment=self.op(f"/events/{event}/leaders","owner",dict(leader_id=actor["id"],active=True,reserved_quota=1),
                               published["resource_version"])
            self.referral=assignment["effects"]["referral_code"]
        self.events[label]=event
        self.note("new published synthetic event",label=label,event=event,online_capacity=places,assigned_leader=leader)
        return event

    def form(self,user):
        return dict(first_name="Sample",last_name=user,phone="0000000000",gender="female",
                    national_id="NU-EVALUATION-"+user,age_group_code="18_29")

    def application(self,event,user,files=()):
        return self.op(f"/events/{event}/applications",user,dict(application=self.form(user)|{"file_ids":list(files)},
                         source={"kind":"direct","referral_code":None}))

    def view(self,rid,user="owner"):
        return self.req("GET",f"{OPS}/registrations/{rid}",user).json()

    def approve(self,rid):
        pending=self.view(rid)
        require(pending["booking_state"]=="pending","Review requires a pending fixture")
        return self.op(f"/registrations/{rid}/review","owner",dict(decision="approve",reason="Eligible synthetic case"),
                       pending["version"])

    def counts(self,event):
        stats=self.req("GET",f"{OPS}/events/{event}/stats","owner").json()
        require(stats["source"]=="native_postgresql","Native counts required")
        return stats["quota"]

    def records(self,event):
        return self.sql("""SELECT r.id, r.status::text AS status, r.income_band_code AS income,
                       ARRAY(SELECT file_id FROM phase2_registration_documents WHERE registration_id=r.id ORDER BY position) files
                       FROM registrations r JOIN events e ON e.id=r.event_id WHERE e.public_id=$1 ORDER BY r.id""",event)

    def branches(self):
        for label in ("open","full"):
            event=self.event(label)
            if label=="full":
                self.approve(self.application(event,"filler")["resource_id"])
            before=self.counts(event)["online"]
            file=self.req("POST","/api/v2/files",label,201,data={"purpose":"supporting_document"},
                          files={"file":("Sample-B.png",doc("B"),"image/png")}).json()["id"]
            created=self.application(event,label,[file])
            rid=created["resource_id"]
            v=self.view(rid)
            require(created["effects"]["status"]==v["registration"]["status"]=="pending","Expected Pending")
            require([d["id"] for d in v["registration"]["supporting_documents"]]==[file],"Wrong file association")
            path=f"/api/v2/files/{file}/content"
            control=self.req("GET",path,"owner")
            digest=hashlib.sha256(control.content).hexdigest()
            require(control.content==doc("B"),"Organizer readback differs")
            denials={}
            for actor in ("unrelated","other_org"):
                denied=self.req("GET",path,actor,403)
                require(denied.headers.get("Content-Type","").startswith("application/json") and
                        doc("B") not in denied.content,"Expected refusal with no file content")
                denials[actor]=denied.status_code
            self.note("T2 associated positive control and independent negative file reads",event=event,registration=rid,
                      file=file,sha256=digest,denials=denials,positive=200,returned_document_on_denial=False)
            decision=self.approve(rid)
            after=self.counts(event)["online"]
            own=self.view(rid,label)
            expected="confirmed" if label=="open" else "waitlisted"
            rows=self.records(event)
            target=next(r for r in rows if r["id"]==rid)
            require(own["booking_state"]==expected and own["review"]["state"]=="eligible","Wrong owner-visible decision")
            require(own["registration"]["status"]==target["status"]==("approved" if label=="open" else "waiting")
                    and target["files"]==[file] and target["income"] is None,"DB row mismatch")
            require(before["available"]==(label=="open") and after["available"]==0 and
                    after["approved"]-before["approved"]==int(label=="open"),"Unexpected online allocation")
            self.note("T1 authorized decision, fresh participant GET and SQL readback",event=event,registration=rid,
                      before=before,pending=v["booking_state"],decision=decision["operation_id"],own=expected,
                      review=own["review"]["state"],after=after,row=target)

    def duplicate(self):
        event=self.event("cross-route",2,leader=True)
        before=self.counts(event)
        online=self.application(event,"cross")
        submission,batch=uid(),uid()
        envelope=dict(contract_version="rose.offline-sync.v2",batch_id=batch,
                      items=[dict(client_submission_id=submission,application=self.form("cross"))])
        path=f"/api/v2/events/{event}/offline-batches"
        receipt=self.req("POST",path,"leader",json=envelope).json()["items"][0]
        self.note("T5 assisted intake after online intake",event=event,online_operation=online["operation_id"],
                  assisted_submission=submission,batch=batch,code=receipt["code"],outcome=receipt["outcome"],before=before)
        self.approve(online["resource_id"])
        # If a second pending row exists, flag the divergence for review.
        rows=self.records(event)
        after=self.counts(event)
        self.note("T5 reviewed online row and reconciled both pools",after=after,rows=rows)
        require(receipt["outcome"]=="duplicate" and receipt["code"]=="ALREADY_REGISTERED" and
                len(rows)==1 and rows[0]["status"]=="approved" and sum(v["approved"] for v in after.values())==1,
                "Cross-route identity or quota mismatch")

    def race(self):
        event=self.event("last-place")
        ids=[self.application(event,actor)["resource_id"] for actor in ("race_a","race_b")]
        before=self.counts(event)
        # Two legitimate distinct applicants, each receiving one ordinary owner decision.
        with ThreadPoolExecutor(max_workers=2) as pool:
            decisions=list(pool.map(self.approve,ids))
        rows=self.records(event)
        after=self.counts(event)
        self.note("Two overlapping organizer decisions for one place",event=event,ids=ids,before=before,
                  decisions=[d["operation_id"] for d in decisions],rows=rows,after=after)
        require(sorted(r["status"] for r in rows)==["approved","waiting"] and after["online"]["approved"]==1,
                "Final-place allocation mismatch")

    def reviewer(self):
        t=datetime.now(timezone.utc)
        data=dict(title="Separate reviewer "+self.root.name[-8:],overview="Synthetic",location="Test hall",
                  start_time=(t+timedelta(days=1)).isoformat(),end_time=(t+timedelta(days=2)).isoformat(),
                  online_quota=2,offline_quota=1)
        foreign=self.req("POST","/api/v1/events","other_org",201,json=data).json()["public_id"]
        file=self.req("POST","/api/v2/files","unrelated",201,data={"purpose":"supporting_document"},
                      files={"file":("Sample-A.png",doc("A"),"image/png")}).json()["id"]
        rid=self.req("POST",f"/api/v1/events/{foreign}/registrations","unrelated",201,
                     json=self.form("unrelated")|{"file_ids":[file]}).json()["id"]
        url=f"/api/v2/files/{file}/content"
        allowed=self.req("GET",url,"other_org")
        denied=self.req("GET",url,"owner",403)
        require(allowed.content==doc("A") and denied.headers["Content-Type"].startswith("application/json")
                and doc("A") not in denied.content,"Cross-event control failed")
        self.note("Second organizer owns a separate event and can read only its sample",event=foreign,
                  registration=rid,file=file,owner_status=200,foreign_status=403,sha256=hashlib.sha256(allowed.content).hexdigest())

    def browser(self,mode):
        if mode=="peer-detail":
            prior=sorted(self.attempts.glob("browser-*/browser.json"),key=lambda p:p.stat().st_mtime,reverse=True)
            for path in prior:
                previous=json.loads((path.parent/"result.json").read_text())
                if previous.get("status")=="LOCAL_VERIFIED" and previous["case"]=="browser" and previous["source_sha"]==self.result["source_sha"]:
                    original=json.loads(path.read_text())
                    result=subprocess.run(["node",HERE/"browser.cjs",mode,self.root,original["event"],original["registration"]],creationflags=HIDDEN,env=self.browser_env)
                    require(result.returncode==0,"Phone-sized organizer observation incomplete")
                    self.note("Mobile organizer inspected recorded fixture",original_case=path.parent.name)
                    return
            raise ValueError("Run a successful browser case on this instance first")
        offline_mode=mode in ("offline","offline_sandbox","offline_bundled")
        event=self.event(mode,leader=offline_mode)
        if mode=="browser-full":
            self.approve(self.application(event,"filler")["resource_id"])
        before=self.counts(event)
        args=["node",str(HERE/"browser.cjs"),mode,str(self.root),event]
        result=subprocess.run(args,creationflags=HIDDEN,env=self.browser_env)
        if result.returncode and offline_mode:
            self.note("Read-only reconciliation after incomplete browser flow",event=event,rows=self.records(event),
                batches=self.sql("SELECT batch_id FROM phase2_sync_batches b JOIN events e ON e.id=b.event_id WHERE e.public_id=$1",event),
                documents=self.sql("SELECT operation_id FROM phase2_offline_documents d JOIN events e ON e.id=d.event_id WHERE e.public_id=$1",event))
        require(result.returncode==0,"See browser.json for last observed step")
        log=json.loads((self.root/"browser.json").read_text())
        rows=self.records(event)
        after=self.counts(event)
        self.note("Independent browser case SQL readback",event=event,rows=rows,before=before,after=after)
        if offline_mode:
            require(len(rows)==1 and rows[0]["id"]==log["registration"],"Expected one reconciled offline application")
            gaps=[]
            if log["offline_file_inputs"]:
                require(len(rows[0]["files"])==1,"Offline attachment missing or duplicated")
                file=rows[0]["files"][0]
                require(self.req("GET",f"/api/v2/files/{file}/content","owner").content==doc("B"),
                        "Restarted attachment bytes differ")
                self.note("Restarted offline attachment associated and read back",file=file,sha256=hashlib.sha256(doc("B")).hexdigest())
            else:
                gaps.append("No offline document file input on tested build")
            if not log["disconnected_cold_launch"]:
                gaps.append("Offline cold navigation failed; cached draft read after loading the shell online")
            self.result["gaps"]=gaps
        else:
            target=[row for row in rows if row["id"]==log["registration"]]
            expected={"browser":"approved","browser-full":"waiting","lost-ack":"pending"}[mode]
            require(len(rows)==(2 if mode=="browser-full" else 1) and len(target)==1 and
                    target[0]["files"]==[log["file"]] and target[0]["status"]==expected and
                    after["online"]["approved"]-before["online"]["approved"]==int(mode=="browser"),
                    "Browser registration or quota readback mismatch")

    def cold_shell(self):
        event=self.event("cold-shell",leader=True)
        result=subprocess.run(["node",HERE/"cold-shell.cjs",self.root,event],env=self.browser_env,creationflags=HIDDEN)
        log=json.loads((self.root/"cold-shell.json").read_text(encoding="utf-8"))
        rows=self.records(event)
        self.note("Read-only reconciliation of four independent warm sessions",event=event,rows=rows)
        require(result.returncode==0,"See independently warmed profiles in cold-shell.json")
        require(len(rows)==len(log["tests"])==4,"Warm session count")
        for item in log["tests"]:
            row=next(r for r in rows if r["id"]==item["registration"])
            require(row["status"]=="pending" and len(row["files"])==1,"Warm sync association")
            doc=self.sql("""SELECT operation_id,sha256,encode(sha256(content),'hex') byte_hash
                         FROM phase2_offline_documents WHERE file_id=$1 AND submission_id=$2""",
                         row["files"][0],item["local"]["submission"])
            assert doc==[dict(operation_id=item["local"]["fileOperation"],sha256=item["local"]["sha256"],byte_hash=item["local"]["sha256"])]
            self.note("Warm sync document matched queued bytes, submission and persisted pending registration",
                      flavor=item["flavor"],path=item["pathname"],registration=row["id"],document=doc[0])

    def offline_recovery(self):
        event=self.event("recovery",leader=True)
        run=subprocess.run(["node",HERE/"offline-recovery.cjs",self.root,event],env=self.browser_env,creationflags=HIDDEN)
        require(run.returncode==0,"See recovery.json for observed client state")
        log=json.loads((self.root/"recovery.json").read_text())
        if log["cold"]!="opened offline":
            self.result["gaps"]=["Disconnected cold shell failed before online-assisted inspection: "+log["cold"]]
        docs=self.sql("""SELECT d.operation_id,d.file_id,d.sha256,encode(sha256(d.content),'hex') AS byte_hash,
                          r.registration_id FROM phase2_offline_documents d JOIN events e ON e.id=d.event_id
                          JOIN phase2_registration_documents r USING(file_id)
                          WHERE e.public_id=$1 AND d.submission_id=$2 ORDER BY r.position""",event,log["submission"])
        before=self.records(event)
        batch=self.sql("""SELECT batch_id, receipt FROM phase2_sync_batches b JOIN events e ON e.id=b.event_id
                        WHERE e.public_id=$1""",event)
        submissions=self.sql("""SELECT client_submission_id FROM phase2_sync_submissions s JOIN events e ON e.id=s.event_id
                              WHERE e.public_id=$1""",event)
        self.note("SQL after client cleared local data",rows=before,documents=docs,batches=[b["batch_id"] for b in batch],submissions=submissions)
        require(len(before)==1 and before[0]["status"]=="pending" and len(docs)==2 and
                [b["batch_id"] for b in batch]==[log["batch"]] and
                submissions==[{"client_submission_id":log["submission"]}],"Receipt or row cardinality mismatch")
        receipt=json.loads(batch[0]["receipt"])["items"][0]
        require(receipt["registration_id"]==before[0]["id"] and receipt["client_submission_id"]==log["submission"],"Batch receipt association")
        for db,local in zip(docs,log["reopenedFiles"]):
            content=self.req("GET",f"/api/v2/files/{db['file_id']}/content","owner").content
            require(db["operation_id"]==local["id"] and db["registration_id"]==before[0]["id"] and
                    hashlib.sha256(content).hexdigest()==db["sha256"]==db["byte_hash"]==local["sha256"],"Byte association mismatch")
        decision=self.approve(before[0]["id"])
        require(self.records(event)[0]["status"]=="approved","Assisted eligibility decision")
        self.note("Authorized organizer decision on reconciled application",decision=decision["operation_id"])


if __name__=="__main__":
    from acceptance_cases import EXTRA
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sha")
    parser.add_argument("--runtime-root",type=Path)
    parser.add_argument("--evidence",type=Path)
    parser.add_argument("--cache-readback",action="store_true",help="Hash public cache responses before disconnect in the full offline case")
    parser.add_argument("--short-profile",action="store_true",help="Use a shorter profile path under the same evidence root and volume")
    cases=("branches","reviewer","duplicate","race","browser","browser-full","peer-detail","lost-ack","offline","offline_sandbox","offline_bundled","cold_shell","offline_recovery")
    cases+=tuple(EXTRA)
    parser.add_argument("case",choices=(*cases,"all"))
    args=parser.parse_args()
    failures=0
    selected=[case for case in cases if case!="offline"] if args.case=="all" else [args.case]
    for case in selected:
        e=Evaluation(args.sha,case,args.runtime_root,args.evidence)
        short_profile=args.short_profile or args.case=="all"
        e.browser_env.update(NU_OFFLINE_CACHE_READ=str(int(args.cache_readback)),NU_OFFLINE_SHORT_PROFILE=str(int(short_profile)))
        try:
            if case in EXTRA:
                EXTRA[case](e)
            elif case in ("browser","browser-full","peer-detail","offline","offline_sandbox","offline_bundled","lost-ack"):
                e.browser(case)
            else:
                getattr(e,case)()
            e.result["status"]="OBSERVED" if e.result.get("gaps") else "LOCAL_VERIFIED"
            failures+=int(bool(e.result.get("gaps")))
        except Exception as error:
            failures+=1
            e.result.update(status="FAILED",failure=f"{type(error).__name__}: {error}"[:400])
        e.result["finished"]=now()
        save(e.root/"result.json",e.result)
        print(case,e.result["status"],e.root.name,e.result.get("failure",""),flush=True)
    sys.exit(int(bool(failures)))
