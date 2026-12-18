"""Render a local desk. Audio stays in the input tree, report data stays under output."""

import csv
import hashlib
import os
import shutil
from collections import Counter
from pathlib import Path
from urllib.parse import quote

from .dataset import HERE, _write, js
from .grouping import REASONS

ACTIONS = ["保留", "待审", "改标", "剔除", "负例"]


def root_url(source, out):
    try:
        rel = Path(os.path.relpath(source, out)).as_posix()
        return quote(rel, safe="/") + "/"
    except ValueError:  # Different Windows volumes
        return source.as_uri().rstrip("/") + "/"


def csvsafe(row):
    return [
        "'" + v
        if isinstance(v, str) and v.startswith(("=", "+", "-", "@", "\t", "\r"))
        else v
        for v in row
    ]


def export(source, out, cats, parts, table, bank):
    signature = hashlib.sha256(js([parts, cats]).encode())
    summary = Counter()
    totals = Counter()
    cases = {}
    limit = 0
    groups = []
    counts = {}
    n = 0
    duration = 0
    train_ids = set()
    test_ids = set()
    with (out / "初版清洗清单.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            [
                "ID",
                "分包",
                "原目录",
                "亚型",
                "亚型名称",
                "初判",
                "建议归属",
                "主要依据",
                "最近本类中心",
                "最近外类",
                "外类中心余弦",
                "参考样本",
                "参考亚型",
                "参考余弦",
                "SVM",
                "段内外差dB",
                "语音",
                "音乐",
                "削波比例",
                "主峰Hz",
                "事件秒数",
                "原始标注",
                "WAV相对路径",
                "音频指纹",
                "异常",
                "重复关联ID",
                "分组键",
            ]
        )
        for (s, c), records in table.items():
            rows = []
            atoms = {}
            for r, j, own, other, external, ref in bank.score(out, records):
                t, a, d, reason = bank.decide(r, j, own, other, external, ref)
                key = f"{s}.{c}.{t}.{a}.{d}.{reason}.{j}"
                atom = atoms.setdefault(
                    key,
                    {
                        "k": key,
                        "s": s,
                        "c": c,
                        "t": t,
                        "a": a,
                        "d": d,
                        "r": reason,
                        "p": j,
                        "n": 0,
                        "avg": 0.0,
                        "e": 0.0,
                    },
                )
                atom["n"] += 1
                atom["avg"] += own
                atom["e"] += external
                anchor, sub, pred, sim, gap = ref
                issues = "、".join(r.issues)
                row = [
                    r.uid,
                    Path(r.path).name,
                    key,
                    r.ann,
                    r.duration,
                    r.delta,
                    r.tone,
                    r.speech,
                    r.voice_peak,
                    r.music,
                    r.hz,
                    own,
                    other,
                    external,
                    anchor,
                    sub,
                    pred,
                    sim,
                    j,
                    r.clip,
                    issues,
                    r.seconds,
                    r.top,
                    r.previous,
                    gap,
                    r.txt,
                ]
                rows.append(row)
                previous = f"U{r.previous + 1:06d}" if r.previous is not None else ""
                w.writerow(
                    csvsafe(
                        [
                            r.code,
                            parts[s],
                            cats[c],
                            t,
                            bank.types[t][2],
                            ACTIONS[a],
                            cats[d] if d >= 0 else "",
                            REASONS[reason],
                            own,
                            cats[other] if other >= 0 else "",
                            external,
                            anchor,
                            sub,
                            sim if anchor else "",
                            pred,
                            r.delta,
                            r.speech,
                            r.music,
                            r.clip,
                            r.hz,
                            r.seconds,
                            js(r.ann),
                            r.path,
                            r.digest,
                            issues,
                            previous,
                            key,
                        ]
                    )
                )
                summary[s, c, t, a] += 1
                totals[s, a] += 1
                duration += r.duration
                n += 1
                signature.update(r.digest.encode())
                if s == 0 and a == 0:
                    if r.digest in train_ids:
                        raise ValueError("训练候选含重复")
                    train_ids.add(r.digest)
                if s == 1:
                    test_ids.add(r.digest)
                if s == 0 and a not in cases and not r.issues:
                    cases[a] = [s, c, row]
            for atom in atoms.values():
                for name in ("avg", "e"):
                    atom[name] = round(atom[name] / atom["n"], 5)
                if s == 0 and c == 0 and atom["n"] > limit:
                    focus = atom["t"]
                    limit = atom["n"]
            groups.extend(atoms.values())
            tag = f"{s}_{c}"
            counts[tag] = len(rows)
            data = f'loadRows("{tag}",{js(rows)})'
            signature.update(data.encode("utf8"))
            _write(out / f"data/{tag}.js", data)
    if test_ids & train_ids:
        raise ValueError("训练候选存在跨包重复")
    if sum(g["n"] for g in groups) != sum(map(len, table.values())):
        raise ValueError("条数不一致")
    with (out / "分组概览.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["分包", "原目录", "亚型", "名称", "总量", *ACTIONS])
        for s, c, t in sorted({k[:3] for k in summary}):
            nums = [summary[s, c, t, a] for a in range(5)]
            w.writerow(
                csvsafe([parts[s], cats[c], t, bank.types[t][2], sum(nums), *nums])
            )
    signature.update(js(bank.types).encode())
    manifest = {
        "v": signature.hexdigest()[:16],
        "cats": cats,
        "parts": parts,
        "classes": list(range(len(cats))),
        "focus": focus,
        "audioRoot": root_url(source, out),
        "act": ACTIONS,
        "types": bank.types,
        "reasons": REASONS,
        "counts": counts,
        "n": n,
        "hours": round(duration / 3600, 2),
        "groups": groups,
        "cases": cases,
        "refs": len(bank.ids),
        "cuts": bank.cuts,
        "nCent": len(bank.centers),
        "trusted": bank.trusted,
    }
    _write(out / "data/catalog.js", "const DB=" + js(manifest) + ";")
    for filename in (
        "index.html",
        "desk.css",
        "guide.css",
        "guide.js",
        "actions.js",
        "audio.js",
        "desk.js",
    ):
        shutil.copyfile(HERE.parent / "web" / filename, out / filename)
    stats = {
        "files": n,
        "centers": len(bank.centers),
        "reference_count": len(bank.ids),
        "groups": len({k[:3] for k in summary}),
        "duration_hours": manifest["hours"],
        "counts": {
            parts[s]: {name: totals[s, a] for a, name in enumerate(ACTIONS)}
            for s in range(3)
            if any(k[0] == s for k in table)
        },
        "test_overlap_after_filter": len(test_ids & train_ids),
    }
    _write(out / "summary.json", js(stats))
    print(js(stats))
    print("复核台", out / "index.html")
    return manifest
