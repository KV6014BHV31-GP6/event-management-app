"""Join the controller's actual evidence, takes and frames. A missing pin stops the edit."""
import argparse
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import textwrap
import wave
from foley import make

EDIT = json.loads(Path(__file__).with_name("edit.json").read_text(encoding="utf8"))
FPS = EDIT["fps"]

def require(condition, message):
    if not condition:
        raise ValueError(message)

def save(path, data):
    path.write_text(json.dumps(data,indent=2,ensure_ascii=False)+"\n",encoding="utf8")

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def pin():
    return dict(path=None,sha256=None)

def template(cut):
    voice=[]
    for start,end,text in EDIT["voiceDraft"][cut]:
        voice.append(dict(**pin(),start=start,text=text,cues=[],receipts=[],windowEnd=end))
    shots={}
    for start,end,key,role in EDIT["shots"][cut]:
        shots[key]=dict(**pin(),take=None,kind="video",inFrame=0,playFrames=end-start,
                        receipts=[],fixture=None,sourceBuild=None)
        if role=="actor":
            shots[key]["performanceReceipt"]=None
    # Names in the controller's capture plan. Only the actual manifest can resolve these.
    planned={"participant":"01-participant-open","picker":"01-participant-open","submit":"01-participant-open",
             "pending":"01-participant-open","organizer":"02-organizer-confirm","document":"02-organizer-confirm",
             "eligibility":"02-organizer-confirm","confirmed":"02-organizer-confirm","fullPending":"03-participant-full",
             "fullDecision":"04-organizer-waiting","waiting":"04-organizer-waiting",
             "technicalRetest":"05-evaluation-view-desktop"}
    for key in shots.keys() & planned.keys():
        shots[key]["take"]=planned[key]
        shots[key]["inFrame"]=None
    return dict(cut=cut,buildSha=None,captureManifest=pin(),language="en",voice="bm_george",
                fixtures={"primary":None,"full":None},receipts={},shots=shots,takes=voice,
                gates={"freeze":None,"pilotApproval":None,"approvedPilot":pin()} if cut=="master" else {})

def checked(base, obj, label):
    require(isinstance(obj,dict) and obj.get("path"),f"{label}: missing path")
    fp=(base/obj["path"]).resolve()
    require(fp.is_file(),f"{label}: missing file {fp}")
    require(digest(fp)==obj.get("sha256"),f"{label}: SHA-256 differs or missing for {fp}")
    return fp

def stamp(ms):
    secs, ms = divmod(ms,1000)
    mins, sec = divmod(secs,60)
    hrs, minute = divmod(mins,60)
    return f"{hrs:02}:{minute:02}:{sec:02},{ms:03}"

def probe(path, exe):
    proc=subprocess.run([exe,"-v","error","-select_streams","v:0","-count_frames",
        "-show_entries","stream=codec_name,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration:format=duration",
        "-of","json",str(path)],check=True,capture_output=True,text=True)
    metadata=json.loads(proc.stdout)
    streams=metadata["streams"]
    require(len(streams)==1,f"Missing picture stream in {path.name}")
    return dict(**streams[0],containerDuration=metadata["format"].get("duration"))

def measured_cues(f, t, hi, label):
    start = t["start"]
    captions = []
    with wave.open(str(f),"rb") as audio:
        frames=math.ceil(Fraction(audio.getnframes()*FPS,audio.getframerate()))
        duration_ms=math.ceil(Fraction(audio.getnframes()*1000,audio.getframerate()))
    require(frames>0 and start+frames<=hi,label+": measured take would be clipped")
    require(t["cues"] and " ".join(c["text"].strip() for c in t["cues"])==t["text"].strip(),
            label+": caption words differ from final take transcript")
    prev=0
    for cue in t["cues"]:
        begin,end=cue["startMs"],cue["endMs"]
        require(type(begin) is int and type(end) is int and prev<=begin<end<=duration_ms,label+": cue out of bounds")
        words=cue["text"].strip()
        require(re.search("[A-Za-z]",words) and not re.search(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]",words),
                label+": expected English caption")
        lines=textwrap.wrap(words,58,break_long_words=False)
        require(1<=len(lines)<=2,label+": split long cue at a measured phrase boundary")
        offset=Fraction(start*1000,FPS)
        captions.append(dict(text="\n".join(lines),startMs=round(offset+begin),
            endMs=min(round(offset+end),round(hi*1000/FPS)),timestampMs=None,confidence=None))
        prev=end
    return frames,captions

def conform(manifest, out, ffprobe):
    m=json.loads(manifest.read_text(encoding="utf-8-sig"))
    cut=m["cut"]
    require(cut in EDIT["shots"],"Unknown cut")
    require(m.get("language")=="en" and m.get("voice")=="bm_george","Expected English bm_george takes")
    require(re.fullmatch("[a-f0-9]{40}",m.get("buildSha") or ""),"Missing full product build SHA")
    base=manifest.resolve().parent
    raw_path=checked(base,m.get("captureManifest"),"actual capture source-manifest")
    raw=json.loads(raw_path.read_text(encoding="utf-8-sig"))
    require(raw.get("source_sha")==m["buildSha"] and raw.get("real_ui") is True
            and raw.get("api_response_mocking") is False,"Capture source / build mismatch")
    clips={clip["take"]:clip for clip in raw["clips"]}
    receipts={key:checked(base,val,"receipt "+key) for key,val in m["receipts"].items()}
    def evidence(ids,label):
        require(isinstance(ids,list) and ids and all(key in receipts for key in ids),label+": evidence receipt required")
    if cut=="master":
        g=m["gates"]
        for key in ["freeze","pilotApproval"]:
            evidence([g[key]],key)
            record=json.loads(receipts[g[key]].read_text(encoding="utf-8-sig"))
            require(record.get("status")=="ACCEPTED" and record.get("by")=="root",key+": root acceptance required")
            if key=="freeze":
                require(record.get("buildSha")==m["buildSha"],"Freeze does not match filmed build")
            else:
                checked(base,g["approvedPilot"],"approved pilot")
                require(record.get("pilotSha256")==g["approvedPilot"]["sha256"],"Approved pilot bytes differ")
                for shot in ["opening","closing"]:
                    id_=m["shots"][shot]["performanceReceipt"]
                    evidence([id_],shot)
                    require(record.get("actorPerformance",{}).get(shot)==m["receipts"][id_]["sha256"],
                            "Accepted pilot performance revision differs: "+shot)
        require(m["fixtures"]["full"] and m["fixtures"]["full"]!=m["fixtures"]["primary"],
                "Provide two different real synthetic fixture IDs")
    public=out/"public"
    public.mkdir()
    font=Path(__file__).resolve().parent/"remotion"/"font"/"Inter.woff2"
    require(digest(font)=="fb865a5087637ba194b14aef6f0558214f3c4b3ec939e3c0812c66de41036a47","Inter font differs")
    shutil.copyfile(font,public/"Inter.woff2")
    def media(path,sha):
        name=sha+path.suffix.lower()
        dest=public/name
        if not dest.exists():
            shutil.copyfile(path,dest)
            require(digest(dest)==sha,"Staged media differs: "+name)
        return name
    shots=[]
    probes={}
    for start,end,key,role in EDIT["shots"][cut]:
        s=m["shots"][key]
        sha=s["sha256"]
        source_build=s["sourceBuild"]
        if s.get("take"):
            clip=clips[s["take"]]
            sha=clip["sha256"]
            f=checked(raw_path.parent,dict(path=clip["file"],sha256=sha),key)
            source_build=raw["source_sha"]
        else:
            f=checked(base,s,key)
        evidence(s["receipts"],key)
        if role=="actor":
            evidence([s["performanceReceipt"]],key+" performance")
        if role in ("primary","full"):
            require(source_build==m["buildSha"],key+": capture SHA differs")
            require(s["fixture"] and s["fixture"]==m["fixtures"][role],key+": fixture mismatch")
        if role=="evaluation":
            if key!="peerObservation":
                require(source_build==m["buildSha"],key+": evaluation build differs")
        kind=s["kind"]
        require(kind in ("video","still"),key+": invalid media kind")
        if role=="actor" or key in ("picker","submit","fullDecision"):
            require(kind=="video",key+": requires moving footage")
        start_in=s["inFrame"]
        play=s.get("playFrames",end-start)
        require(type(play) is int and 0<play<=end-start,key+": invalid playFrames")
        if key in ("picker","submit","fullDecision"):
            require(play>1,key+": selected action needs moving frames")
        require(type(start_in) is int and start_in>=0,key+": invalid inFrame")
        pr=probes.get(str(f))
        if not pr:
            pr=probes[str(f)]=probe(f,ffprobe)
        if kind=="video":
            if role=="actor":
                require(play==end-start and Fraction(pr["avg_frame_rate"])==FPS and
                        int(pr["nb_read_frames"])>=start_in+play,key+": actor frames or rate mismatch")
            duration=pr.get("duration") or pr.get("containerDuration")
            require(duration and Fraction(duration)+Fraction(1,1000)>=Fraction(start_in+play,FPS),
                    key+": source is too short for the selected window")
        else:
            require(start_in==0 and int(pr["nb_read_frames"])==1 and f.suffix.lower() in (".png",".jpg",".jpeg",".webp"),
                    key+": expected single authentic still")
        s_out=dict(id=key,start=start,end=end,role=role,kind=kind,inFrame=start_in,playFrames=play,src=media(f,sha))
        if key in ("confirmed","fullPending","fullDecision","waiting","quota"):
            s_out["caseLabel"]=("Available-place case" if role=="primary" else "Full-event case")+"  ·  "+s["fixture"]
        shots.append(s_out)
    takes=[]
    captions=[]
    windows=EDIT["voiceDraft"][cut]
    require(len(m["takes"])==len(windows),"One measured take per editorial voice window")
    for i,(t,(lo,hi,_)) in enumerate(zip(m["takes"],windows)):
        label=f"take {i+1}"
        f=checked(base,t,label)
        evidence(t["receipts"],label)
        start=t["start"]
        require(type(start) is int and lo<=start<hi,label+": invalid placement")
        frames, take_cues = measured_cues(f,t,hi,label)
        captions.extend(take_cues)
        takes.append(dict(start=start,frames=frames,src=media(f,t["sha256"])))
    closing=EDIT["shots"][cut][-1][0]
    foley=[]
    for key,frame,volume in [("phone-touch",59,.68),("paper-lift",105,.84),
                             ("phone-land",closing+82,.8),("paper-land",closing+98,.84)]:
        make(public,key)
        foley.append(dict(id=key,src=key+".wav",start=frame,frames=15,volume=volume))
    srt="\n\n".join(f"{i}\n{stamp(c['startMs'])} --> {stamp(c['endMs'])}\n{c['text']}" for i,c in enumerate(captions,1))
    (out/"captions.en.srt").write_text(srt+"\n",encoding="utf8")
    save(out/"props.json",dict(cut=cut,shots=shots,takes=takes,foley=foley,captions=captions))
    save(out/"input-receipt.json",dict(manifest=m,manifestSha256=digest(manifest),sources=probes,
         editSha256=digest(Path(__file__).with_name("edit.json")),propsSha256=digest(out/"props.json"),
         srtSha256=digest(out/"captions.en.srt"),public={f.name:digest(f) for f in public.iterdir()}))

def main():
    p=argparse.ArgumentParser()
    subs=p.add_subparsers(dest="cmd",required=True)
    new=subs.add_parser("template")
    new.add_argument("cut",choices=EDIT["shots"])
    new.add_argument("out",type=Path)
    lock=subs.add_parser("prepare")
    lock.add_argument("manifest",type=Path)
    lock.add_argument("out",type=Path)
    lock.add_argument("--ffprobe",default="ffprobe")
    a=p.parse_args()
    if a.cmd=="template":
        with a.out.open("x",encoding="utf8") as out:
            json.dump(template(a.cut),out,indent=2)
        return
    a.out.mkdir(parents=True,exist_ok=False)
    try:
        conform(a.manifest,a.out,a.ffprobe)
    except Exception as err:
        save(a.out/"blocked.json",{"status":"BLOCKED","reason":str(err)})
        raise SystemExit(str(err))

if __name__=="__main__":
    main()
