"""Encode real synthetic image/PDF files for upload boundary checks."""
from pathlib import Path
import sys
from PIL import Image

out=Path(sys.argv[1])
image=Image.new("RGB",(32,24),(38,100,160))
for suffix in ("png","jpg","gif","webp","pdf"):
    image.save(out/("sample."+suffix))
pdf=(out/"sample.pdf").read_bytes()
index=pdf.rindex(b"startxref")
padding=8*1024*1024-len(pdf)
(out/"limit.pdf").write_bytes(pdf[:index]+b"%"+b" "*(padding-2)+b"\n"+pdf[index:])
