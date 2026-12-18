"""Generate reproducible public fixtures using oscillators and noise only."""

import csv
import wave

import numpy as np

RATE = 16000
VOICES = {
    "火警": [("F2", "高频分组蜂鸣"), ("F3", "间歇谐波蜂鸣"), ("F6", "快速短上扫")],
    "警笛声": [("S2", "往复尖峰滑音"), ("S4", "高低双音交替")],
    "固定电话铃声": [("T2", "电子快颤铃"), ("T4", "短双响与等间隔短铃")],
}


def synth(code, seed):
    rng = np.random.default_rng(seed)
    t = np.arange(RATE * 4) / RATE
    z = np.maximum(t - 0.4, 0)
    frequency, gate = {
        "F2": (3400, ((z % 0.31) < 0.19) & ((z % 1.45) < 1.13)),
        "F3": (1330, (z % 0.91) < 0.49),
        "F6": (1150 + 1550 * (z % 0.46) / 0.46, (z % 0.46) < 0.42),
        "S2": (670 + 620 * (1 - np.cos(2 * np.pi * z / 1.3)) / 2, np.ones_like(z)),
        "S4": (730 + 310 * ((z % 0.84) < 0.42), np.ones_like(z)),
        "T2": (560, ((z % 0.065) < 0.038) & ((z % 1.8) < 1.05)),
        "T4": (480, ((z % 1.8) < 0.26) | (((z % 1.8) > 0.39) & ((z % 1.8) < 0.65))),
    }[code]
    phase = (
        np.cumsum(
            np.broadcast_to(frequency, t.shape) * (1 + rng.uniform(-0.008, 0.008))
        )
        * 2
        * np.pi
        / RATE
    )
    y = 0.46 * (np.sin(phase) + 0.32 * np.sin(phase * 2))
    y *= gate * ((t >= 0.4) & (t < 3.6))
    return (y + rng.normal(0, 0.0013, len(t))).astype(np.float32)


def write_clip(p, sig):
    p.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(p), "wb") as f:
        f.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        f.writeframes((np.clip(sig, -1, 1) * 32767).astype("<i2").tobytes())
    p.with_suffix(".txt").write_text("0.40\t3.60\t合成事件\t1\n", encoding="utf8")


def generate(base):
    source = base / "input"
    marker = base / ".synthetic-v1"
    if base.exists() and any(base.iterdir()) and not marker.exists():
        raise ValueError(f"演示目录非空，请另选 --output 路径 {base}")
    base.mkdir(exist_ok=True, parents=True)
    marker.touch()
    anchors = base / "references.csv"
    n = 0
    with anchors.open("w", encoding="utf-8-sig", newline="") as f:
        out = csv.writer(f)
        out.writerow(["path", "target", "subtype", "title"])
        for c, items in VOICES.items():
            for code, title in items:
                for i in range(15):
                    split = "train" if i < 12 else "test"
                    p = source / split / c / f"{code}-{i:02d}.wav"
                    write_clip(p, synth(code, n))
                    if i < 3:
                        out.writerow([p.relative_to(source).as_posix(), c, code, title])
                    n += 1
            write_clip(
                source / "negative" / c / "noise.wav",
                np.random.default_rng(n).normal(0, 0.1, RATE * 4),
            )
    write_clip(source / "train/火警/near-siren.wav", synth("S2", 301))
    write_clip(source / "train/火警/silence.wav", np.zeros(RATE * 4))
    write_clip(source / "train/火警/clipped.wav", synth("F2", 305) * 5)
    write_clip(source / "train/火警/duplicate.wav", synth("F2", 5))
    write_clip(source / "train/火警/test-copy.wav", synth("F2", 12))
    write_clip(source / "train/火警/bad-time.wav", synth("F2", 320))
    (source / "train/火警/bad-time.txt").write_text(
        "0.4\t9.0\t合成事件\t1\n", encoding="utf-8"
    )
    return source, base / "report", anchors
