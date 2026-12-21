"""Generate descriptor-contract cases from the real backend functions.

Usage: python3 -I gen_fixture.py <ComfyUI checkout> <out.json>
"""
import json, sys
sys.path.insert(0, sys.argv[1])
from comfy_execution.jobs import (
    count_previewable_outputs, get_outputs_summary, normalize_outputs, project_job_outputs,
)

def f(name, **extra):
    return {"filename": name, "subfolder": "", "type": "output", **extra}

LONG = "L" * 1500
cases = {
    "two saved images": {"9": {"images": [f("a.png"), f("b.png")]}},
    "temp images only": {"9": {"images": [f("a.png", type="temp"), f("b.png", type="temp")]}},
    "image plus inline text list": {"9": {"images": [f("a.png")], "text": ["done"]}},
    "image plus bare text string": {"9": {"images": [f("a.png")], "text": "report"}},
    "text only short (PreviewAny tuple)": {"5": {"text": ("hello",)}},
    "text only long (truncated preview)": {"5": {"text": (LONG,)}},
    "long text plus image in other node": {"5": {"text": [LONG]}, "9": {"images": [f("a.png")]}},
    "animated gif pair": {"9": {"images": [f("a.gif")], "animated": [True]}},
    "video under gifs with mp4 format": {"9": {"gifs": [f("clip.mp4", format="video/h264-mp4", frame_rate=8)]}},
    "gif under gifs with image format": {"9": {"gifs": [f("a.gif", format="image/gif")], "images": [f("b.png")]}},
    "audio": {"9": {"audio": [f("a.flac")]}},
    "custom key with video format": {"9": {"ui": [f("clip.mp4", format="video/mp4")]}},
    "custom key obj": {"9": {"ui": [f("model.obj")]}},
    "custom key md (saved text file)": {"9": {"ui": [f("notes.md")]}},
    "saved text file plus image": {"9": {"images": [f("a.png")]}, "3": {"ui": [f("n.txt")]}},
    "latent file with no renderer plus image": {"9": {"images": [f("a.png")], "ui": [f("s.latent")]}},
    "bare 3d filename under 3d key": {"9": {"3d": ["model.glb"]}},
    "bare 3d filename under custom key": {"9": {"files": ["shape.GLB"]}, "8": {"images": [f("a.png")]}},
    "3d suffix string under text": {"9": {"text": ["model.glb"]}, "8": {"images": [f("a.png")]}},
    "3d dict under 3d": {"9": {"3d": [f("m.glb")]}},
    "item without filename": {"9": {"images": [f("a.png"), {"subfolder": "", "type": "output"}]}},
    "non-string filename": {"9": {"images": [f("a.png"), {"filename": 7, "type": "output"}]}},
    "text content dict without filename": {"9": {"text": [{"content": "plain"}]}},
    "duplicate file listed twice": {"9": {"images": [f("a.png"), f("a.png")]}},
    "same file from two nodes": {"9": {"images": [f("a.png")]}, "10": {"images": [f("a.png")]}},
    "temp preview before saved output": {"3": {"images": [f("p.png", type="temp")]}, "9": {"images": [f("a.png")]}},
    "subfolder file": {"9": {"images": [f("a.png", subfolder="x/y")]}},
    "audio format non-string": {"9": {"audio": [f("c.wav", format=42)]}},
    "tuple of image dicts": {"9": {"images": (f("a.png"), f("b.png"))}},
    "large non-text report key": {"9": {"images": [f("a.png")], "report": ["R" * 100000]}},
    "animated only node plus images": {"1": {"animated": [True]}, "9": {"images": [f("a.png")]}},
    "non previewable payload only": {"9": {"ui": [{"report": "x"}]}},
}
out = []
for name, outputs in cases.items():
    count, preview = get_outputs_summary(outputs)
    row = {"outputs_count": count, "previewable_outputs_count": count_previewable_outputs(outputs)}
    if preview is not None:
        row["preview_output"] = preview
    projected = project_job_outputs(outputs)
    out.append({
        "name": name,
        "row": row,
        "descriptors": projected,
        "detail": normalize_outputs(outputs),
        "projected_count": count_previewable_outputs(projected),
    })
json.dump(out, open(sys.argv[2], "w"), indent=1)
print(len(out), "cases")
