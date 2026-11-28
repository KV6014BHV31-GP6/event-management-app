"""Produce a source-bound technical observation pack without reading private fixtures."""
import argparse
import hashlib
import json
import platform
from pathlib import Path
from runtime import HERE, OUT, now, save

PACK=Path("E:/NU_Local_Environment_20261014/continuation/20261128-austin-ben")
CASES=("branches","reviewer","duplicate","race","browser","browser-full","peer-detail","lost-ack","offline")


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def summarize(run,sha,candidate=False):
    if Path(run).name!=run:
        raise ValueError("Use the run directory name")
    work=OUT/"runs"/run
    runtime=read(work/"runtime.json")
    if runtime["source_sha"]!=sha:
        raise ValueError("Source SHA does not match runtime")
    template=read(PACK/"evaluation/session_template.json")
    results={}
    for path in work.glob("*/result.json"):
        result=read(path)
        if result["source_sha"]!=sha:
            raise ValueError("Mixed source evidence")
        results.setdefault(result["case"],[]).append((result["start"],path,result))
    attempts=[]
    sessions=[]
    media=[]
    findings=[]
    coverage=[]
    for case in CASES:
        ordered=sorted(results.get(case,[]))
        if not ordered:
            coverage.append(dict(case=case,status="NOT_RUN"))
            continue
        for _,path,res in ordered:
            attempts.append(dict(case=case,path=path.relative_to(work).as_posix(),status=res.get("status","INCOMPLETE"),
                                 reason=res.get("failure"),gaps=res.get("gaps",[])))
        _,path,res=ordered[-1]
        logpath=path.parent/"browser.json"
        log=read(logpath) if logpath.is_file() else {}
        passed=res.get("status")=="LOCAL_VERIFIED"
        coverage.append(dict(case=case,source=path.relative_to(work).as_posix(),state=res.get("status","INCOMPLETE"),
                             gaps=res.get("gaps",[])))
        for obs in res["observations"]:
            method=obs["method"]
            if not (method.startswith(("T1 ","T2 ","T5 ","Two overlapping","Second organizer","Independent browser"))):
                continue
            task_id=method.split()[0] if method.startswith(("T1 ","T2 ","T5 ")) else {
                "reviewer":"T2","lost-ack":"T3","race":"Capacity race","offline":"Offline restart",
                "browser":"T1","browser-full":"T1"}[case]
            row=template["rowTemplate"].copy()
            row.update(attemptId=f"{path.parent.name}-{len(sessions)+1}",anonymousId="technical-runner",
                       observationType="technical",role="scripted synthetic actors",device=platform.platform(),
                       browser=log.get("browser","HTTP test client"),buildSHA=sha,observedAt=obs["at"],
                       taskId=task_id,taskStart=res["start"],taskEnd=obs["at"],attemptKind="first",
                       expected=method,actual=obs,completion="completed" if passed else "partial",
                       sourceFile=path.relative_to(work).as_posix(),caseRef=obs.get("registration",obs.get("event")),
                       quoteReason="Technical run",limitations=res.get("gaps",[]))
            sessions.append(row)
        for obs in log.get("observations",[]):
            if "ref_in_viewport" in obs:
                findings.append(dict(case=case,method=obs["action"],actual=obs,source=logpath.relative_to(work).as_posix(),
                                     immediately_visible=obs["ref_in_viewport"],focus_in_detail=obs["focus_in_detail"]))
            if "items" in obs:
                findings.append(dict(case=case,method=obs["action"],actual=obs["items"],
                                     source=logpath.relative_to(work).as_posix()))
        for file in sorted(path.parent.iterdir()):
            if file.suffix not in {".png",".webm"} or file.name.startswith("Sample-"):
                continue
            media.append(dict(file=file.relative_to(work).as_posix(),sha256=digest(file),bytes=file.stat().st_size))
    # Source transcriptions stay in their original controlled handoff.
    sources=["sources/austin_feedback.md","evaluation/AUSTIN_PEER_FEEDBACK.md","ASSESSMENT_MAP.md","EVALUATION_PROTOCOL.md"]
    peer=[
        dict(id="detail",reporter="Group peer; sender not visible",source="IMG-A",reported="Organizer View required scrolling to the selected application.",
             proposed="Show the matched detail immediately and focus it."),
        dict(id="navigation",reporter="Same group peer",source="IMG-A",reported="Requested role-specific navigation including restricting Offline drafts.",
             proposed="Retest open menus for Guest, participant and assigned leader."),
        dict(id="upload",reporter="Austin",source="IMG-B and IMG-C",reported="Asked where mobile supporting documents were uploaded, asked for examples and requested offline document support.",
             proposed="Test the labelled picker and byte readback on each supported device and after restart.")
    ]
    for finding in peer:
        finding.update(product_fix_sha=None,product_retest=None)
    for device in ("Files","Photo Library","Camera","HEIC"):
        coverage.append(dict(case="T4 "+device,state="NOT_RUN",reason="No physical iPhone observation supplied"))
    technical_gates=[]
    for finding in findings:
        if "immediately_visible" in finding:
            met=finding["immediately_visible"] and finding["focus_in_detail"]
            technical_gates.append(dict(task="Organizer View immediate matched detail and focus",met=met,source=finding["source"]))
        elif isinstance(finding["actual"],list):
            leader=finding["case"]=="offline"
            technical_gates.append(dict(task=finding["method"]+" role menu",met=("Offline drafts" in finding["actual"])==leader,
                                        source=finding["source"]))
    package=dict(schema="nu.ben.evaluation/1",generated=now(),source_sha=sha,run=run,
                 acceptance="OPEN",complete_UAT=False,human_sessions=[],sessions=sessions,
                 source_hashes={s:digest(PACK/s) for s in sources},reported_peer_feedback=peer,
                 technical_findings=findings,technical_gates=technical_gates,coverage=coverage,all_attempts=attempts,media=media,
                 rubric="Only MLO1 excerpt and source map available. Full official rubric and weights unverified.",
                 reporting_time_harness_sha256={p.name:digest(p) for p in HERE.iterdir() if p.suffix in {".py",".cjs",".mjs"}},
                 historical_study="REAL_USER_STUDY_NOT_RUN",
                 source_stage="controller-designated frozen candidate" if candidate else "worker baseline",
                 frozen_integrated_candidate="See observed technical gates and coverage" if candidate else "NOT_RUN")
    save(work/"evaluation-pack.json",package)
    print(work/"evaluation-pack.json")
    return all(g["met"] for g in technical_gates) and all(c.get("state")=="LOCAL_VERIFIED" for c in coverage if not c["case"].startswith("T4"))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run")
    parser.add_argument("sha")
    parser.add_argument("--candidate",action="store_true",help="Controller has designated this exact SHA for candidate evaluation")
    args=parser.parse_args()
    raise SystemExit(0 if summarize(args.run,args.sha,args.candidate) else 1)
