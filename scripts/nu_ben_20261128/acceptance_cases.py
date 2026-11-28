"""Additional acceptance cases using synthetic product operations and read-only SQL."""
import hashlib
import os
import secrets
import subprocess
from uuid import uuid4

from runtime import HERE, HIDDEN


def envelope(data):
    return dict(contract_version="rose.demo-journey.v1",operation_id=str(uuid4()),data=data)


def batch(form):
    return dict(contract_version="rose.offline-sync.v2",batch_id=str(uuid4()),items=[
        dict(client_submission_id=str(uuid4()),application=form)])


def application(e, event, actor, *, extra=None, referral=None):
    body=envelope(dict(application=e.form(actor) | (extra or {}),
                       source=dict(kind="leader_referral" if referral else "direct",referral_code=referral)))
    response=e.req("POST",f"/api/v2/operations/events/{event}/applications",actor,expected=None,json=body)
    return body["operation_id"],response


def assisted_first(e):
    event=e.event("assisted-first",2,leader=True)
    before=e.counts(event)
    assert min(q["available"] for q in before.values())>=2
    actor="reverse_"+e.root.name[-8:]
    e.req("POST","/api/v1/users",expected=201,json={"username":"ben_"+actor,"password":e.secret["seed"]})
    payload=batch(e.form(actor))
    first=e.req("POST",f"/api/v2/events/{event}/offline-batches","leader",json=payload).json()["items"][0]
    assert first["outcome"]=="accepted" and first["registration_status_at_recording"]=="pending"
    op,second=application(e,event,actor)
    e.note("Assisted first, matching signed-in application second",event=event,batch=payload["batch_id"],
           assisted=first["client_submission_id"],online=op,registration=first["registration_id"],second_status=second.status_code)
    assert op!=first["client_submission_id"] and second.status_code==409 and "IMMUTABLE_CONFLICT" in second.text
    decision=e.approve(first["registration_id"])
    rows=e.records(event)
    after=e.counts(event)
    e.note("One persisted registration and one offline quota debit",before=before,after=after,rows=rows,
           decision=decision["operation_id"])
    assert len(rows)==1 and rows[0]["id"]==first["registration_id"] and rows[0]["status"]=="approved"
    assert before["offline"]["available"]-after["offline"]["available"]==1
    assert before["online"]==after["online"]


def roles(e):
    assigned=e.event("assigned",leader=True)
    other=e.event("unassigned")
    for label,user,event,expected in (("guest",None,assigned,401),("participant","open",assigned,403),
             ("unassigned leader","leader",other,403),("foreign organizer","other_org",assigned,403)):
        payload=batch(e.form("scope-"+str(uuid4())[:8]))
        path=f"/api/v2/events/{event}/offline-batches"
        response=e.req("POST",path,user,expected=None,json=payload)
        e.note("Direct offline batch scoped by role and event",role=label,event=event,status=response.status_code)
        assert response.status_code==expected
        submission=payload["items"][0]["client_submission_id"]
        document=f"/api/v2/events/{event}/offline-submissions/{submission}/documents/{uuid4()}"
        read=e.req("GET",document,user,expected)
        put=e.req("PUT",document,user,expected,files={"file":("Sample-B.png",(e.root/"Sample-B.png").read_bytes(),"image/png")})
        e.note("Offline document receipt and upload refused",role=label,event=event,read=read.status_code,put=put.status_code)
    assert not e.records(assigned) and not e.records(other)
    registered=e.application(assigned,"open")["resource_id"]
    for actor in ("other_org","unrelated"):
        path=f"/api/v2/operations/registrations/{registered}"
        read=e.req("GET",path,actor,403)
        body=envelope(dict(decision="approve",reason="Synthetic control"))
        body["expected_version"]=e.view(registered)["version"]
        review=e.req("POST",path+"/review",actor,403,json=body)
        e.note("Private registration and review refusal",actor=actor,registration=registered,read=read.status_code,review=review.status_code)
    assert e.records(assigned)[0]["status"]=="pending"


def income_referral(e):
    event=e.event("verified-referral",2,leader=True)
    valid=e.referral
    other=e.event("different-referral",2,leader=True)
    invalid=e.referral
    leader=e.req("GET","/api/v1/users/me","leader").json()["id"]
    for label,code in (("invalid","synthetic-unknown-code"),("different event",invalid)):
        op,response=application(e,event,"open",referral=code)
        e.note("Refused referral",operation=op,referral_case=label,status=response.status_code)
        assert response.status_code==422 and not e.records(event)
    op,response=application(e,event,"open",referral=valid,extra={"income_band_code":"SYNTH_TEST_ONLY"})
    assert response.status_code==200
    rid=response.json()["resource_id"]
    source=e.view(rid)["attribution"]
    db=e.sql("""SELECT r.income_band_code AS band,j.data->>'source_kind' AS source,
                   j.data->>'attributed_leader_id'=$2 AS assigned_leader
                   FROM registrations r JOIN journey_state j ON j.key='registration:'||r.id WHERE r.id=$1""",rid,leader)
    assert source["source_kind"]=="leader_referral" and source["attributed_leader_id"]==leader
    assert db==[dict(band="SYNTH_TEST_ONLY",source="leader_referral",assigned_leader=True)]
    null=e.application(other,"open")["resource_id"]
    assert e.records(other)==[dict(id=null,status="pending",income=None,files=[])]
    e.note("Validated referral, stored band and true NULL",event=event,operation=op,registration=rid,null_registration=null,sql=db)
    result=subprocess.run(["node",HERE/"browser.cjs","income-ui",e.root,event,rid,null],env=e.browser_env,creationflags=HIDDEN)
    assert result.returncode==0,"See browser.json for income, Share and role checks"


def attendance(e):
    event=e.event("connected-check-in",2,leader=True,checkin_now=True)
    rid=e.application(event,"open")["resource_id"]
    e.approve(rid)
    root=f"/api/v2/operations/events/{event}"
    data=dict(device_id="synthetic-acceptance",attendance_operation_id=str(uuid4()),registration_id=rid)
    for action in ("attendance/intents","attendance"):
        version=e.req("GET",root,"leader").json()["workflow"]["version"]
        receipt=e.op(f"/events/{event}/{action}","leader",data,version)
        e.note("Assigned staff check-in",stage=action,operation=receipt["operation_id"],state=receipt["effects"]["state"],registration=rid)
    result=e.req("GET",root+"/attendance/"+data["attendance_operation_id"],"leader").json()
    db=e.sql("SELECT data->>'operation_id' op FROM journey_state WHERE key=$1","arrival:"+rid)
    assert result["state"]=="arrived" and db==[dict(op=data["attendance_operation_id"])]
    e.note("Persisted arrival matched server receipt",registration=rid,sql=db)
    second=e.application(event,"full")["resource_id"]
    e.approve(second)
    ui=subprocess.run(["node",HERE/"browser.cjs","staff-checkin",e.root,event,second],env=e.browser_env,creationflags=HIDDEN)
    assert ui.returncode==0,"Check-in browser observation incomplete"
    arrival=e.sql("SELECT data->>'operation_id' op FROM journey_state WHERE key=$1","arrival:"+second)
    assert len(arrival)==1 and arrival[0]["op"]
    e.note("UI arrival read back in SQL",registration=second,arrival=arrival)
    people=e.sql("""SELECT count(DISTINCT r.phone) phones,count(DISTINCT r.national_id) identities,
                   count(*) FILTER(WHERE r.status::text='approved') approved
                   FROM registrations r JOIN events e ON e.id=r.event_id WHERE e.public_id=$1""",event)
    assert people==[dict(phones=1,identities=2,approved=2)]
    e.note("One shared phone across two distinct confirmed identities",sql=people)


def formats(e):
    # Pillow is installed in the host's normal Python. The API virtualenv stays isolated.
    subprocess.run([os.environ.get("NU_FIXTURE_PYTHON","D:/Python312/python.exe"),"-B",HERE/"sample-formats.py",e.root],check=True,creationflags=HIDDEN)
    event=e.event("file-formats",2)
    files=[]
    for name,mime in (("sample.png","image/png"),("sample.jpg","image/jpeg"),("sample.gif","image/gif"),
                      ("sample.webp","image/webp"),("sample.pdf","application/pdf"),("limit.pdf","application/pdf")):
        data=(e.root/name).read_bytes()
        uploaded=e.req("POST","/api/v2/files","open",201,data={"purpose":"supporting_document"},files={"file":(name,data,mime)}).json()
        recovered=e.req("GET",uploaded["url"],"open").content
        assert recovered==data and uploaded["size"]==len(data)
        files.append(uploaded["id"])
        e.note("Uploaded format and byte-for-byte owner readback",name=name,file=uploaded["id"],size=len(data),mime=mime,sha256=hashlib.sha256(data).hexdigest())
    for name,data,mime,status in (("too-large.pdf",(e.root/"limit.pdf").read_bytes()+b" ","application/pdf",413),
                  ("sample.heic",(HERE/"synthetic.heic").read_bytes(),"image/heic",422),
                  ("empty.pdf",b"","application/pdf",422)):
        response=e.req("POST","/api/v2/files","open",status,data={"purpose":"supporting_document"},files={"file":(name,data,mime)})
        e.note("Rejected upload",name=name,bytes=len(data),status=response.status_code)
    denied,response=application(e,event,"open",extra={"file_ids":files[:4]})
    assert response.status_code==422 and e.records(event)==[]
    accepted,response=application(e,event,"open",extra={"file_ids":files[:3]})
    assert response.status_code==200 and e.records(event)[0]["files"]==files[:3]
    e.note("Four-file association refused, three accepted",refused_operation=denied,accepted_operation=accepted,rows=e.records(event))
    result=subprocess.run(["node",HERE/"browser.cjs","picker-errors",e.root,event],env=e.browser_env,creationflags=HIDDEN)
    assert result.returncode==0,"See browser.json for selection and validation evidence"


def guest_status(e):
    event=e.event("guest-status")
    body=envelope(dict(application=e.form("guest-"+e.root.name[-8:]),source=dict(kind="direct",referral_code=None)))
    response=e.http.post("http://127.0.0.1:8758/api/v2/operations/events/"+event+"/applications",
        headers={"X-Application-Key":secrets.token_urlsafe(32)},json=body,timeout=15)
    assert response.status_code==200
    rid=response.json()["resource_id"]
    rows=e.records(event)
    assert len(rows)==1 and rows[0]["id"]==rid and rows[0]["status"]=="pending"
    e.note("Account-free original Guest application and SQL",event=event,operation=body["operation_id"],registration=rid,rows=rows)
    run=subprocess.run(["node",HERE/"access-controls.cjs","guest",e.root,rid],env=e.browser_env,creationflags=HIDDEN)
    assert run.returncode==0,"See access.json"


def local_access(e):
    event=e.event("local-access",leader=True)
    run=subprocess.run(["node",HERE/"access-controls.cjs","local",e.root,event],env=e.browser_env,creationflags=HIDDEN)
    rows=e.records(event)
    assert not rows
    e.note("Read-only SQL after local access controls",event=event,rows=rows)
    assert run.returncode==0,"See access.json"


def shared_phone(e):
    event=e.event("shared-phone",2,leader=True)
    before=e.counts(event)
    online=e.application(event,"cross")
    request=batch(e.form("local-"+e.root.name[-8:]))
    assisted=e.req("POST",f"/api/v2/events/{event}/offline-batches","leader",json=request).json()["items"][0]
    assert assisted["outcome"]=="accepted" and assisted["client_submission_id"]!=online["operation_id"]
    assert e.counts(event)==before
    for rid in (online["resource_id"],assisted["registration_id"]):
        v=e.view(rid)
        assert v["booking_state"]=="pending" and v["review"]["state"]=="awaiting_review"
        body=envelope(dict(decision="approve",reason="Eligible synthetic case"))
        body["expected_version"]=v["version"]
        path=f"/api/v2/operations/registrations/{rid}/review"
        receipt=e.req("POST",path,"owner",json=body).json()
        assert e.req("POST",path,"owner",json=body).json()==receipt
        assert e.view(rid)["review"]["state"]=="eligible"
        e.note("Confirmed on eligible review; original review operation returned identical receipt",registration=rid,operation=body["operation_id"])
    stats=e.counts(event)
    assert all(before[pool]["available"]-stats[pool]["available"]==1 for pool in ("online","offline"))
    db=e.sql("""SELECT count(DISTINCT r.phone) phones,count(DISTINCT r.national_id) people,
               count(*) FILTER (WHERE r.status::text='approved') approved FROM registrations r
               JOIN events e ON e.id=r.event_id WHERE e.public_id=$1""",event)
    assert db==[dict(phones=1,people=2,approved=2)]
    attribution=e.view(assisted["registration_id"])["attribution"]
    leader=e.req("GET","/api/v1/users/me","leader").json()["id"]
    source=e.sql("""SELECT r.channel::text route, r.income_band_code income, j.data->>'source_kind' source,
                  (j.data->>'entry_operator_id')=$2 operator_matches, j.data->>'attributed_leader_id' referral
                  FROM registrations r JOIN journey_state j ON j.key='registration:'||r.id WHERE r.id=$1""",
                  assisted["registration_id"],leader)
    assert source==[dict(route="offline",income=None,source="unknown",operator_matches=True,referral=None)]
    assert attribution["entry_operator_id"]==leader and attribution["attributed_leader_id"] is None
    e.note("Shared phone with distinct online and assisted identities; unknown referral stayed separate from operator",
           online=online["operation_id"],assisted=assisted["client_submission_id"],sql=db,assisted_source=source,before=before,after=stats)


def revoked(e,action):
    name="ben_gate_"+e.root.name[-8:]
    account=e.op("/accounts","owner",dict(username=name,password=e.secret["seed"],role="leader",synthetic=True))
    event=e.event("revoked")
    workflow=e.req("GET","/api/v2/operations/events/"+event,"owner").json()["workflow"]
    e.op(f"/events/{event}/leaders","owner",dict(leader_id=account["resource_id"],active=True,reserved_quota=1),workflow["version"])
    e.note("Dedicated managed synthetic staff fixture",event=event,create_operation=account["operation_id"])
    run=subprocess.run(["node",HERE/"access-controls.cjs","revoked",e.root,event,name,account["resource_id"],
        str(account["resource_version"]),action],env=e.browser_env,creationflags=HIDDEN)
    rows=e.records(event)
    uploads=e.sql("SELECT d.operation_id FROM phase2_offline_documents d JOIN events e ON e.id=d.event_id WHERE e.public_id=$1",event)
    e.note("Read-only SQL following fresh verification refusal",rows=rows,uploads=uploads)
    assert not rows and not uploads and run.returncode==0,"See access.json"


EXTRA={fn.__name__:fn for fn in (assisted_first,roles,income_referral,attendance,formats,guest_status,local_access,shared_phone)}
EXTRA.update(revoked_sync=lambda e:revoked(e,"Manually sync selected event"),
             revoked_download=lambda e:revoked(e,"Download selected event"))
