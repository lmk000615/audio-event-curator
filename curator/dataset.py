"""Discover split/class folders. Cache CPU work in self-contained, restartable blocks."""

from __future__ import annotations

import hashlib
import json
import os
import re
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import acoustics as ac

BLOCK = 128
HERE = Path(__file__).resolve().parent
TAXONOMY = json.loads((HERE / "taxonomy.json").read_text("utf-8"))
MODEL = HERE.parent / "models" / "yamnet.onnx"
MODEL_DIGEST = "d3835ffbbd4a1bb3e777f0ca217b5007907f5171dd5d17c4236b95b2af8f908e"


def js(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


@dataclass
class Sample:
    uid: int
    split: int
    cat: int
    path: str
    txt: str
    ann: list
    issues: list
    digest: str
    duration: float
    delta: float | None
    tone: float
    clip: float
    speech: float
    music: float
    voice_peak: float
    top: int
    hz: int
    seconds: float
    lo: int
    mid: int
    hi: int
    db: float
    duplicate: str = ""
    previous: int | None = None

    @property
    def good(self):
        return not (self.issues or self.duplicate or self.clip >= 0.03 or self.db < -95)

    @property
    def code(self):
        return f"U{self.uid + 1:06d}"


def discover(root, parts=None):
    if not root.is_dir():
        raise ValueError(f"数据目录不存在 {root}")
    if not parts:
        for layout in [
            ("训练集/正常", "测试集", "训练集/负样例"),
            ("train", "test", "negative"),
            ("80%", "20%", "negative"),
        ]:
            if (root / layout[0]).is_dir():
                parts = layout
                break
        else:
            parts = (".", None, None)
    parts = list(parts)
    for part in parts:
        if part and (Path(part).is_absolute() or ".." in Path(part).parts):
            raise ValueError("分包必须是数据根目录下的相对路径")
    if not parts[0] or len(set(filter(None, parts))) != len(list(filter(None, parts))):
        raise ValueError("训练目录必填，各分包不能重复")
    folders = {}
    for split, part in enumerate(parts):
        if not part or not (root / part).is_dir():
            continue
        for d in sorted((root / part).iterdir()):
            if not d.is_dir() or d.name.startswith("."):
                continue
            names = {ent.name for ent in os.scandir(d) if ent.is_file()}
            wav = sorted(n for n in names if n.lower().endswith(".wav"))
            if not wav:
                continue
            if not re.fullmatch(r"[\w .()（）+-]{1,80}", d.name):
                raise ValueError(f"类名含有不支持的字符 {d.name!r}")
            txt = {n[:-4]: n for n in names if n.lower().endswith(".txt")}
            folders[split, d.name] = [(n, txt.get(n[:-4], "")) for n in wav]
    cats = sorted(
        {c for s, c in folders if s == 0},
        key=lambda c: (list(TAXONOMY).index(c) if c in TAXONOMY else len(TAXONOMY), c),
    )
    if not cats:
        raise ValueError(
            "未找到训练录音。需要 train/类名/*.wav 或 训练集/正常/类名/*.wav"
        )
    extra = {c for s, c in folders if c not in cats}
    if extra:
        raise ValueError(f"以下类目缺少训练目录 {sorted(extra)}")
    jobs = []
    for c, cat in enumerate(cats):
        for s, part in enumerate(parts):
            files = folders.get((s, cat), [])
            for start in range(0, len(files), BLOCK):
                rows = [
                    ((Path(part) / cat / wav).as_posix(), txt)
                    for wav, txt in files[start : start + BLOCK]
                ]
                jobs.append((len(jobs), s, c, rows))
    return cats, [Path(x).as_posix() if x else "" for x in parts], jobs


def _write(path, text):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def _extract(args):
    root, out, whole, salt, job = args
    block, split, category, rows = job
    prefix = out / "work" / str(block)
    cache = prefix.with_suffix(".npz")
    meta = prefix.with_suffix(".json")
    images = out / "spectra" / f"{block}.js"
    status = prefix.with_suffix(".done")
    digest = hashlib.sha256((salt + js(job)).encode("utf-8"))
    for rel, txt in rows:
        f = root / rel
        for p in [f, f.with_name(txt)] if txt else [f]:
            st = p.stat()
            digest.update(f"{st.st_size}/{st.st_mtime_ns};".encode())
    token = digest.hexdigest()
    if (
        all(p.is_file() for p in (status, meta, images, cache))
        and status.read_text() == token
    ):
        return True
    _write(status, "pending")
    table = []
    pictures = []
    vectors = []
    for j, (rel, txt) in enumerate(rows):
        p = root / rel
        try:
            x, sha = ac.wav(p)
            if txt:
                ann, bad = ac.annfile(p.with_name(txt))
            else:
                ann, bad = (
                    [[0, len(x) / 16000, "全段", 1]],
                    ([] if whole else ["标注缺失"]),
                )
            vec, jpeg, stats = ac.calc(x, ann, bad)
        except Exception as exc:
            raise RuntimeError(
                f"解码或提取失败 {rel}，请核对文件后重试。已完成块可复用。"
            ) from exc
        table.append(
            [
                block * BLOCK + j,
                split,
                category,
                rel,
                txt,
                ann,
                sorted(set(bad)),
                sha,
                *stats,
            ]
        )
        vectors.append(vec)
        pictures.append(jpeg)
    np.savez(cache, x=np.array(vectors, dtype=np.float16))
    _write(meta, js(table))
    _write(images, f"loadSpec({block},{js(pictures)})")
    _write(status, token)
    return False


def extract(root, out, jobs, workers, whole):
    if hashlib.sha256(MODEL.read_bytes()).hexdigest() != MODEL_DIGEST:
        raise ValueError("模型校验失败，请核对 models/yamnet.onnx")
    for sub in ("work", "data", "spectra"):
        (out / sub).mkdir(parents=True, exist_ok=True)
    salt = (
        MODEL_DIGEST
        + str(root)
        + str(whole)
        + hashlib.sha256(Path(ac.__file__).read_bytes()).hexdigest()
    )
    args = [(root, out, whole, salt, j) for j in jobs]
    cached = 0
    with ProcessPoolExecutor(
        max_workers=workers, initializer=ac.init, initargs=(str(MODEL),)
    ) as pool:
        for i, reused in enumerate(pool.map(_extract, args), 1):
            cached += reused
            if i % 10 == 0 or i == len(jobs) or i == 1:
                print(f"特征 {i}/{len(jobs)} 块，复用 {cached} 块", flush=True)
    table = {}
    for k, s, c, rows in jobs:
        samples = [
            Sample(*r) for r in json.loads((out / f"work/{k}.json").read_text("utf8"))
        ]
        if [(r.path, r.txt) for r in samples] != [tuple(row) for row in rows]:
            raise ValueError(f"缓存不匹配 {k}")
        table.setdefault((s, c), []).extend(samples)
    return table


def vectors(out, records):
    # Load one class from its ordered blocks. Never build an N x N distance array.
    chunks = []
    for block in dict.fromkeys(r.uid // BLOCK for r in records):
        with np.load(out / f"work/{block}.npz", allow_pickle=False) as d:
            chunks.append(d["x"])
    x = np.concatenate(chunks).astype(np.float32)
    x[:, :1730] *= np.sqrt(0.65)
    x[:, 1730:] *= np.sqrt(0.35)
    return ac.unit(x)


def deduplicate(table):
    first = {}
    neg = {}
    for split in (1, 0, 2):
        for (s, c), rows in table.items():
            if split != s:
                continue
            for r in rows:
                k = r.digest
                prior = first.get(k)
                if s == 2:
                    if prior and prior.split == 1:
                        r.duplicate, r.previous = "leak", prior.uid
                    elif prior and prior.cat == c:
                        r.duplicate, r.previous = "conflict", prior.uid
                    elif (c, k) in neg:
                        r.duplicate, r.previous = "dup", neg[c, k].uid
                    else:
                        neg[c, k] = r
                elif prior:
                    r.previous = prior.uid
                    if prior.split != s:
                        r.duplicate = "leak"
                    elif prior.cat != c:
                        r.duplicate = prior.duplicate = "conflict"
                        prior.previous = r.uid
                    else:
                        r.duplicate = "dup"
                else:
                    first[k] = r
