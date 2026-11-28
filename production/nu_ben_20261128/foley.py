"""Deterministic, original quiet phone contact and paper-brush Foley, 48 kHz mono PCM."""
import argparse
import array
import math
import random
import sys
import wave
from pathlib import Path

def make(out, kind):
    rate = 48000
    rng = random.Random({"phone-touch":43,"phone-land":262,"paper-lift":105,"paper-land":278}[kind])
    samples = array.array("h")
    slow = last = 0.
    for i in range(int(rate*.48)):
        t = i/rate
        white = rng.uniform(-1,1)
        slow += .18*(white-slow)
        high = white-last
        last = white
        if kind.startswith("phone"):
            decay = .033 if kind.endswith("land") else .017
            env = (1-math.exp(-t/.0017))*math.exp(-t/decay)
            signal = env*(.25*math.sin(math.tau*192*t)+.19*math.sin(math.tau*327*t)+.24*slow)
        else:
            # Two short paper-on-paper fibres with a slower trailing brush.
            envelope = sum(math.exp(-((t-c)/w)**2)*amp for c,w,amp in
                           [(.079,.036,.14),(.177,.062,.11),(.283,.044,.055)])
            signal = envelope*(.43*high+.22*slow)
        samples.append(round(signal*24000))
    if sys.byteorder!="little":
        samples.byteswap()
    with wave.open(str(out/(kind+".wav")),"wb") as f:
        f.setparams((1,2,rate,0,"NONE","not compressed"))
        f.writeframes(samples.tobytes())

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("out",type=Path)
    a=p.parse_args()
    a.out.mkdir(parents=True,exist_ok=False)
    for name in ["phone-touch","phone-land","paper-lift","paper-land"]:
        make(a.out,name)
