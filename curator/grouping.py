"""Fit training-only prototypes, then audit assignments against other categories."""

import csv
import re

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from sklearn.cluster import MiniBatchKMeans
from sklearn.svm import SVC

from .acoustics import unit
from .dataset import TAXONOMY, vectors

REASONS = {
    "normal": "与本类常见声型接近",
    "wrong": "参考亚型和外类中心均支持改标",
    "voice": "疑似混入人声",
    "mask": "强人声且标注内目标不突出",
    "clip": "削波比例偏高",
    "noise": "背景接近且类内匹配弱",
    "low": "标注段与背景能量接近",
    "weak": "低于本类训练分位线",
    "border": "不同大类训练中心接近",
    "cross": "外类中心明显更近",
    "ambig": "参考亚型与原类目不一致",
    "sparse": "可用训练样本偏少",
    "abnormal": "标注或向量异常",
    "quiet": "目标近乎静音",
    "dup": "分包内相同音频",
    "leak": "与测试音频完全相同",
    "conflict": "相同声音的标注互相冲突",
    "music": "传统固话中的旋律铃",
    "tune": "疑似旋律来电铃",
    "negative": "负例，仅作易混对照",
    "nmatch": "负例与本类训练中心高度接近",
    "rare": "分支样本偏少",
}
BASE_TYPES = {
    "X0": [
        -1,
        "标注异常",
        "标注或特征异常",
        "区间、标注或向量异常。请先核实原始文件。",
    ],
    "X4": [-1, "内容重复", "重复与标注冲突", "相同采样率、声道数和音频采样字节。"],
    "X5": [-1, "近静音", "近静音", "标注区间内几乎没有可辨认信号。"],
    "TX": [-1, "旋律铃", "音乐或旋律来电铃", "传统固定电话任务排除旋律铃。"],
}
HUMAN = {
    "婴儿哭",
    "叫喊声",
    "孩子呼唤父母",
    "咳嗽声",
    "speech",
    "voice",
    "cry",
    "cough",
}
PRIORITY = set(list(TAXONOMY)[:6])


def fit_centers(x, priority, seed):
    """Scale the micro-cluster and merge budgets down for small collections."""
    n = len(x)
    if n < 3:
        return unit(x.mean(0, keepdims=True))
    micro = min(96 if priority else 56, max(2, int(2 * np.sqrt(n))), n)
    keep = min(42 if priority else 22, max(2, int(np.sqrt(n / 2))), micro)
    km = MiniBatchKMeans(
        n_clusters=micro,
        random_state=seed,
        n_init=1,
        max_iter=35,
        batch_size=512,
        max_no_improvement=8,
    )
    tags = km.fit_predict(x)
    raw = unit(km.cluster_centers_)
    labels = fcluster(
        linkage(raw, method="average", metric="euclidean"), keep, criterion="maxclust"
    )
    # A singleton would become its own perfect prototype and mask a mislabeled outlier.
    minimum = min(6, max(2, n // 40))
    means = [
        x[labels[tags] == i].mean(0)
        for i in sorted(set(labels))
        if (labels[tags] == i).sum() >= minimum
    ]
    return unit(np.stack(means or [x.mean(0)]))


def read_references(path, cats, types):
    if not path:
        return {}
    refs = {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            rel = row["path"].strip().replace("\\", "/")
            target = cats.index(row["target"].strip())
            code = row["subtype"].strip()
            title = row["title"].strip()
            if (
                not re.fullmatch("[A-Z][A-Z0-9]{0,9}", code)
                or code.startswith(("X", "V", "Z"))
                or code == "TX"
            ):
                raise ValueError(f"参考亚型代码无效 {code}")
            if not re.fullmatch(r"[\w .()（）+、·/-]{1,40}", title):
                raise ValueError(f"参考名称无效 {title!r}")
            if rel in refs:
                raise ValueError(f"重复参考 {rel}")
            if code in types:
                if target != types[code][0] or title != types[code][2]:
                    raise ValueError(
                        f"亚型 {code} 必须对应唯一类目和名称。内置代码请使用 taxonomy.json 的名称。"
                    )
            else:
                types[code] = [
                    target,
                    title[:6],
                    title,
                    "训练参考定义的声型，检查边缘样本是否符合预期。",
                ]
            refs[rel] = code
    return refs


class Bank:
    def __init__(self, cats, table, out, reference_file):
        self.cats = cats
        self.types = {**BASE_TYPES}
        self.cuts = []
        self.sizes = []
        self.trusted = []
        self.owners = []
        centers = []
        self.names = []
        for c, cat in enumerate(cats):
            for code, info in TAXONOMY.get(cat, {}).items():
                if code != "TX":
                    self.types[code] = [c, *info]
        requested = read_references(reference_file, cats, self.types)
        anchor = []
        codes = []
        self.ids = []
        for c, cat in enumerate(cats):
            rows = table[0, c]
            x = vectors(out, rows)
            valid = [i for i, r in enumerate(rows) if r.good]
            # A missing usable center is never replaced with a test/negative example.
            if valid:
                group = fit_centers(x[valid], cat in PRIORITY, 67 + c)
                score = x[valid] @ group.T
                counts = np.bincount(score.argmax(1), minlength=len(group))
                cut = float(np.percentile(score.max(1), 7))
            else:
                group = np.zeros((1, x.shape[1]), np.float32)
                counts = [0]
                cut = 1.0
            self.trusted.append(len(valid))
            self.cuts.append(round(cut, 5))
            self.sizes.append(counts)
            self.owners.extend([c] * len(group))
            centers.extend(group)
            names = []
            membership = score.argmax(1) if valid else None
            for j, center in enumerate(group):
                code = f"Z{c + 1:02d}{j + 1:02d}"
                vals = []
                if valid:
                    chosen = np.flatnonzero(membership == j)
                    vals = [rows[valid[i]].hz for i in chosen]
                hz = round(float(np.median(vals))) if vals else 0
                short = f"{hz} Hz" if hz else "待定义"
                self.types[code] = [
                    c,
                    short,
                    f"{cat} · 分支 {j + 1:02d} · {short}",
                    f"分支内合格训练样本 {int(counts[j])} 条。主峰中位数仅供辨认，可通过整组改标指定语义亚型。",
                ]
                names.append(code)
            self.names.append(names)
            for i in valid:
                if rows[i].path in requested:
                    anchor.append(x[i])
                    codes.append(requested.pop(rows[i].path))
                    self.ids.append(rows[i].code)
        if requested:
            raise ValueError(
                f"参考必须是未重复且通过基础质量检查的正常训练样本。请核对 {list(requested)[:4]}"
            )
        self.centers = np.stack(centers)
        self.owners = np.array(self.owners)
        self.codes = np.array(codes)
        self.ref = np.array(anchor)
        self.svm = None
        if len(set(codes)) >= 2:
            self.svm = SVC(kernel="linear", C=4, class_weight="balanced").fit(
                self.ref, self.codes
            )
            self.w = self.svm.coef_.astype("f")
            self.bias = self.svm.intercept_.astype("f")

    def reference_scores(self, x):
        if not self.ids:
            return [("", "", "", 0.0, 0.0)] * len(x)
        sims = x @ self.ref.T
        best = sims.argmax(1)
        dest = np.array([self.types[t][0] for t in self.codes])
        gap = sims.max(1) - np.where(dest[best, None] != dest[None, :], sims, -1).max(1)
        prediction = [""] * len(x)
        if self.svm is not None:
            # Evaluate libsvm linear one-vs-one votes in one matrix multiplication.
            classes = self.svm.classes_
            vote = np.zeros((len(x), len(classes)), dtype=np.int32)
            margins = x @ self.w.T + self.bias
            if len(classes) == 2:
                prediction = classes[(margins[:, 0] > 0).astype(int)]
            else:
                k = 0
                for a in range(len(classes)):
                    for b in range(a + 1, len(classes)):
                        wins = margins[:, k] > 0
                        vote[:, a] += wins
                        vote[:, b] += ~wins
                        k += 1
                prediction = classes[vote.argmax(1)]
        return [
            (
                self.ids[b],
                str(self.codes[b]),
                str(prediction[i]),
                round(float(sims[i, b]), 5),
                round(float(gap[i]), 5),
            )
            for i, b in enumerate(best)
        ]

    def score(self, out, rows):
        x = vectors(out, rows)
        c = rows[0].cat
        for start in range(0, len(rows), 512):
            block = x[start : start + 512]
            refs = self.reference_scores(block)
            sim = block @ self.centers.T
            own = sim[:, self.owners == c]
            sim[:, self.owners == c] = -2
            for i, r in enumerate(rows[start : start + 512]):
                branch = int(own[i].argmax())
                alt = int(sim[i].argmax())
                other = int(self.owners[alt]) if len(self.cats) > 1 else -1
                yield (
                    r,
                    branch,
                    round(float(own[i, branch]), 5),
                    other,
                    round(float(sim[i, alt]), 5) if other >= 0 else 0.0,
                    refs[i],
                )

    def decide(self, r, j, own, other, external, ref):
        if r.duplicate:
            return "X4", 3, -1, r.duplicate
        if "静音" in r.issues or r.db < -95:
            return "X5", 3, -1, "quiet"
        if r.issues:
            return "X0", 1, -1, "abnormal"
        c = r.cat
        cat = self.cats[c]
        cut = self.cuts[c]
        if r.split == 2:
            near = other if external > own else c
            key = f"V{near + 1:02d}"
            self.types[key] = [
                -1,
                self.cats[near][:6],
                self.cats[near] + " · 易混负例",
                "按最接近的训练中心分组。负例不会转入正例训练候选。",
            ]
            if own >= 0.90 and own >= external:
                return key, 1, c, "nmatch"
            return key, 4, c, "negative"
        _, code, pred, similarity, gap = ref
        target = self.types[code][0] if code else c
        strong = bool(pred and code == pred and similarity >= 0.82 and gap >= 0.065)
        t = self.names[c][j]
        d = c
        if strong and (target == c or target == other and external >= 0.75):
            t = code
            d = target
        if cat == "固定电话铃声" and r.music >= 0.65:
            if "旋律" in "".join(a[2] for a in r.ann):
                return "TX", 3, -1, "music"
            return "TX", 1, c, "tune"
        if r.clip >= 0.08:
            return t, 3, -1, "clip"
        if r.clip >= 0.01:
            return t, 1, d, "clip"
        if cat.lower() not in HUMAN:
            if r.speech >= 0.65 and r.delta is not None and r.delta < 6 and own < cut:
                return t, 3, -1, "mask"
            if r.speech >= 0.18 or r.voice_peak >= 0.50:
                return t, 1, d, "voice"
        if (
            r.delta is not None
            and r.delta < 8
            and cat not in {"孩子呼唤父母", "咳嗽声", "敲门声", "水流声"}
        ):
            if r.delta < 1 and own < cut - 0.04:
                return t, 3, -1, "noise"
            if not (cat in {"家用报警器", "烧水壶", "警笛声"} and r.tone >= 12):
                return t, 1, d, "low"
        if self.trusted[c] < 6:
            return t, 1, d, "sparse"
        if strong and target != c:
            if target == other and external >= 0.82 and external > own + 0.03:
                return t, 2, target, "wrong"
            return t, 1, target, "ambig"
        if other >= 0 and external > 0.60 and external > own + 0.03:
            return t, 1, c, "cross"
        if external > 0.73 and external > own - 0.018:
            return t, 1, c, "border"
        if own < cut and not strong:
            return t, 1, c, "weak"
        if self.sizes[c][j] < 3 and not strong:
            return t, 1, c, "rare"
        return t, 0, c, "normal"
