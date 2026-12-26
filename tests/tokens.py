"""Run after node tests/soak.mjs. Only the synthetic fixture is measured."""
from pathlib import Path
import json
import tiktoken

enc = tiktoken.get_encoding("o200k_base")
samples = json.loads(Path(".test-data/beta-synthetic.json").read_text(encoding="utf-8"))
for key, value in samples.items():
    raw = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    print(key, len(raw.encode()), len(enc.encode_ordinary(raw)))
