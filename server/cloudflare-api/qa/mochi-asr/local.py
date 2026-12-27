import hashlib
import json
import sys
from pathlib import Path
from time import perf_counter

root = Path(sys.argv[1])
sys.path.insert(0, str(root / "py"))
import faster_whisper
import psutil
import numpy as np

proc = psutil.Process()
start = perf_counter()
model = faster_whisper.WhisperModel(str(root / "ct2"), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
load_ms = round(1000 * (perf_counter() - start))
for row in json.loads((root / "manifest.json").read_text()):
    data = (root / f"{row['id']}.wav").read_bytes()[44:]
    assert hashlib.sha256(data).hexdigest() == row["sha256"]
    pcm = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
    cpu = sum(proc.cpu_times()[:2])
    start = perf_counter()
    segments, _ = model.transcribe(pcm, language="vi", beam_size=5, condition_on_previous_text=False, vad_filter=False)
    text = "".join(s.text for s in segments)
    ms = round(1000 * (perf_counter() - start))
    cpu_ms = round(1000 * (sum(proc.cpu_times()[:2]) - cpu))
    print(json.dumps(dict(id=row["id"], text=text, ms=ms, cpu_ms=cpu_ms, load_ms=load_ms, rss=proc.memory_info().rss, peak=getattr(proc.memory_info(), "peak_wset", 0))), flush=True)
