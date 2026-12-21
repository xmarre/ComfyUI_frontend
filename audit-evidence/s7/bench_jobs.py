"""Time get_all_jobs + JSON serialisation. Usage: python3 -I bench_jobs.py <ComfyUI checkout> <history size>"""
import json, statistics, sys, time
sys.path.insert(0, sys.argv[1])
from comfy_execution.jobs import get_all_jobs
n = int(sys.argv[2])
history = {}
for i in range(n):
    history[f"id-{i}"] = {
        "prompt": (i, f"id-{i}", {"1": {"class_type": "X", "inputs": {"text": "p" * 2000}}}, {"create_time": 1_700_000_000_000 + i, "extra_pnginfo": {"workflow": {"id": "w", "nodes": [{"id": k} for k in range(40)]}}}, []),
        "outputs": {"9": {"images": [{"filename": f"{i}-a.png", "subfolder": "", "type": "output"}, {"filename": f"{i}-b.png", "subfolder": "", "type": "output"}]}, "5": {"text": ["t" * 500]}},
        "status": {"status_str": "success", "completed": True, "messages": [["execution_start", {"timestamp": 1}], ["execution_success", {"timestamp": 2}]]},
    }
for limit in (64, 200, 2000):
    samples = []
    for _ in range(7):
        t = time.perf_counter()
        jobs, total = get_all_jobs([], [], history, limit=limit, offset=0)
        body = json.dumps({"jobs": jobs})
        samples.append((time.perf_counter() - t) * 1000)
    print(f"history={n} limit={limit} median_ms={statistics.median(samples):.2f} body_bytes={len(body)}")
