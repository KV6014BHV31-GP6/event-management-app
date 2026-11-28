"""Render a conformed cut and verify the decoded output. Never overwrite an earlier attempt."""
import argparse
from decimal import Decimal
from fractions import Fraction
import json
from pathlib import Path
import shutil
import struct
import subprocess
from conform import EDIT, digest, require, save

def moov_first(path):
    with path.open("rb") as f:
        while h:=f.read(8):
            size,name=struct.unpack(">I4s",h)
            header=8
            if size==1:
                size=struct.unpack(">Q",f.read(8))[0]
                header=16
            if name in (b"moov",b"mdat"):
                return name==b"moov"
            if size<header:
                break
            f.seek(size-header,1)
    return False

def verify(path, cut, ffprobe, ffmpeg, out):
    n=EDIT["shots"][cut][-1][1]
    meta=json.loads(subprocess.check_output([ffprobe,"-v","error","-count_frames","-show_streams",
        "-show_format","-of","json",str(path)],text=True))
    save(out/"probe.json",meta)
    v,a=[next(s for s in meta["streams"] if s["codec_type"]==kind) for kind in ["video","audio"]]
    require((v["codec_name"],v["width"],v["height"],v["pix_fmt"],v["r_frame_rate"],v["avg_frame_rate"],
             int(v["nb_read_frames"]))==("h264",1920,1080,"yuv420p","30/1","30/1",n),"Video stream mismatch")
    require(v.get("field_order")=="progressive" and Decimal(v["start_time"])==0,"Video start/fields")
    require(a["codec_name"]=="aac" and a["sample_rate"]=="48000","Expected 48 kHz AAC")
    for st in [v,a,meta["format"]]:
        require(abs(Decimal(st["duration"])-Decimal(n)/30)<=Decimal(".001"),"Picture/container duration")
    pts=json.loads(subprocess.check_output([ffprobe,"-v","error","-select_streams","v:0","-show_frames",
        "-show_entries","frame=best_effort_timestamp","-of","json",str(path)],text=True))["frames"]
    tb=Fraction(v["time_base"])
    require(len(pts)==n and all(abs(int(frame["best_effort_timestamp"])*tb-Fraction(i,30))<=tb/2
                                for i,frame in enumerate(pts)),"Decoded video PTS are off-grid")
    require(moov_first(path),"Faststart atom missing")
    subprocess.run([ffmpeg,"-hide_banner","-v","error","-xerror","-i",str(path),
                    "-map","0:v:0","-map","0:a:0","-f","null","-"],check=True)
    save(out/"technical.json",dict(status="LOCAL_VERIFIED",cut=cut,frames=n,sha256=digest(path),
        checks=["decoded frame count and CFR PTS","H.264 progressive / AAC 48k","faststart","full A/V decode"],
        viewing="REVIEW_REQUIRED",hearing="REVIEW_REQUIRED"))

def main():
    p=argparse.ArgumentParser()
    p.add_argument("prepared",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--ffmpeg",default="ffmpeg")
    p.add_argument("--ffprobe",default="ffprobe")
    p.add_argument("--node",default="node")
    p.add_argument("--cli-entry",type=Path,help="Optional reviewed CLI adapter, for a restricted loopback-only render host")
    p.add_argument("--concurrency",type=int,default=2)
    args=p.parse_args()
    prep=args.prepared.resolve()
    out=args.out.resolve()
    out.mkdir(parents=True,exist_ok=False)
    try:
        receipt=json.loads((prep/"input-receipt.json").read_text(encoding="utf8"))
        project=Path(__file__).resolve().parent
        require(digest(project/"edit.json")==receipt["editSha256"],"Editorial source changed after conform")
        for f,key in [("props.json","propsSha256"),("captions.en.srt","srtSha256")]:
            require(digest(prep/f)==receipt[key],f+" changed after conform")
        for name,sha in receipt["public"].items():
            require(digest(prep/"public"/name)==sha,"Staged source changed: "+name)
        cut=receipt["manifest"]["cut"]
        comp={"pilot":"BenPilot14","master":"BenRegistration75"}[cut]
        remotion=project/"remotion"
        for pkg in ("@remotion/cli","remotion"):
            ver=json.loads((remotion/"node_modules"/pkg/"package.json").read_text())["version"]
            require(ver=="4.0.547","Unexpected installed "+pkg+" "+ver)
        raw=out/"review-encode.mp4"
        final=out/(comp+".mp4")
        cli=str(args.cli_entry.resolve(strict=True)) if args.cli_entry else "node_modules/@remotion/cli/remotion-cli.js"
        command=[args.node,cli,"render","index.jsx",comp,str(raw),
            "--public-dir="+str(prep/"public"),"--props="+str(prep/"props.json"),"--codec=h264",
            "--audio-codec=aac","--pixel-format=yuv420p","--sample-rate=48000",
            "--license-key=free-license","--concurrency="+str(args.concurrency)]
        save(out/"command.json",command)
        with (out/"render.log").open("x",encoding="utf8") as log:
            subprocess.run(command,cwd=remotion,check=True,stdout=log,stderr=subprocess.STDOUT)
        # AAC packets can extend the container beyond the video by a few ms.
        # Keep every video frame and conform the audio presentation to the edit.
        duration=str(Decimal(EDIT["shots"][cut][-1][1])/EDIT["fps"])
        conform_command=[args.ffmpeg,"-hide_banner","-v","error","-n","-i",str(raw),"-map","0:v:0",
            "-map","0:a:0","-c:v","copy","-af","atrim=duration="+duration+",asetpts=N/SR/TB,apad=whole_dur="+duration,
            "-t",duration,"-c:a","aac","-ar","48000","-b:a","192k","-movflags","+faststart",str(final)]
        save(out/"duration-conform-command.json",conform_command)
        subprocess.run(conform_command,check=True)
        shutil.copyfile(prep/"captions.en.srt",out/(comp+".en.srt"))
        verify(final,cut,args.ffprobe,args.ffmpeg,out)
    except Exception as err:
        save(out/"blocked.json",dict(status="BLOCKED",reason=str(err)))
        raise SystemExit(str(err))

if __name__=="__main__":
    main()
