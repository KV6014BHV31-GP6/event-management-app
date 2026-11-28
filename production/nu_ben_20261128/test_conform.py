"""Editorial contract regressions. The generated PCM below is a timing fixture."""
from pathlib import Path
import tempfile
import unittest
import wave
from conform import EDIT, checked, conform, digest, measured_cues, save, stamp, template

class EditTests(unittest.TestCase):
    def test_no_missing_frames_and_full_case_order(self):
        for cut, length in [("pilot",420),("master",2250)]:
            rows=EDIT["shots"][cut]
            self.assertEqual((rows[0][0],rows[-1][1]),(0,length))
            self.assertEqual([r[1] for r in rows[:-1]],[r[0] for r in rows[1:]])
        self.assertEqual([r[2] for r in EDIT["shots"]["master"] if r[3]=="full"],
                         ["fullPending","fullDecision","waiting"])
        self.assertEqual([r[0] for r in EDIT["voiceDraft"]["master"]]+[2250],
                         [0,180,690,960,1350,1620,2100,2250])

    def test_missing_capture_stops_both_edits(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            for cut in ("pilot","master"):
                m=template(cut)
                m["buildSha"]="0"*40
                save(d/"empty.json",m)
                with self.assertRaisesRegex(ValueError,"actual capture source-manifest: missing path"):
                    conform(d/"empty.json",d,"ffprobe")
                self.assertFalse((d/"props.json").exists())

    def test_changed_source_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            file=d/"receipt"
            file.write_bytes(b"timing fixture")
            ref={"path":"receipt","sha256":digest(file)}
            self.assertEqual(checked(d,ref,"test"),file.resolve())
            file.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"SHA-256 differs"):
                checked(d,ref,"test")

    def test_measured_caption_clock(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"clock.wav"
            with wave.open(str(path),"wb") as f:
                f.setparams((1,2,24000,0,"NONE",""))
                f.writeframes(bytes(2*14000))
            take=dict(start=181,text="Clock check.",cues=[dict(text="Clock check.",startMs=10,endMs=570)])
            frames,cues=measured_cues(path,take,200,"clock")
            self.assertEqual(frames,18)
            self.assertEqual(stamp(cues[0]["startMs"]),"00:00:06,043")
            self.assertEqual(stamp(cues[0]["endMs"]),"00:00:06,603")
            with self.assertRaisesRegex(ValueError,"clipped"):
                measured_cues(path,take,190,"clock")
            take["cues"][0]["text"]="Different."
            with self.assertRaisesRegex(ValueError,"words differ"):
                measured_cues(path,take,200,"clock")

if __name__=="__main__":
    unittest.main()
