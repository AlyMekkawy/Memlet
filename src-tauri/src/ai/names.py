import json
import os
import sys
from pathlib import Path

packages, model = sys.argv[1:3]
sys.path.insert(0, packages)
for folder in Path(packages).glob("nvidia/*/bin"):
    os.add_dll_directory(str(folder))
    os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]

import numpy
from faster_whisper import WhisperModel

speech = WhisperModel(model, device="cuda", compute_type="float16", local_files_only=True)
print(json.dumps("ready"), flush=True)
for line in sys.stdin:
    asked = json.loads(line)
    samples = numpy.frombuffer(Path(asked["window"]).read_bytes()[44:], dtype=numpy.int16)
    segments, _ = speech.transcribe(
        samples.astype(numpy.float32) / 32768,
        language="en",
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500, "speech_pad_ms": 200},
        hotwords=asked["hints"] or None,
        condition_on_previous_text=False,
        word_timestamps=True,
    )
    heard = [
        {
            "start": segment.start,
            "end": segment.end,
            "text": segment.text,
            "words": [{"word": word.word, "start": word.start, "end": word.end} for word in segment.words or []],
        }
        for segment in segments
    ]
    print(json.dumps(heard), flush=True)
