"""Run with python -m unittest discover -s tests -v. No downloads or personal audio."""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

from curator import acoustics
from curator.dataset import discover
from curator.demo import synth, write_clip

ROOT = Path(__file__).resolve().parents[1]


def run_cli(*args):
    return subprocess.run(
        [
            sys.executable,
            "-X",
            "utf8",
            str(ROOT / "curate.py"),
            *map(str, args),
            "--workers",
            "1",
        ],
        text=True,
        encoding="utf8",
        check=True,
        capture_output=True,
    )


def read_rows(folder):
    with (folder / "初版清洗清单.csv").open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


class Pipeline(unittest.TestCase):
    def test_event_offset(self):
        # The first window after cropping is at 1.95 s in the original recording.
        class KnownVectors:
            def run(self, outputs, inputs):
                return np.zeros((3, 521)), np.eye(3), None

        from unittest.mock import patch

        mask = np.zeros(400, bool)
        mask[200:285] = True
        with (
            patch.object(acoustics, "net", KnownVectors()),
            patch.object(acoustics, "inp", "signal", create=True),
        ):
            emb, _, _ = acoustics.enc(np.zeros(64000), mask)
        np.testing.assert_allclose(emb, acoustics.unit(np.array([85, 42, 0], float)))

    def test_demo(self):
        with tempfile.TemporaryDirectory() as t:
            dest = Path(t) / "测试 空格 # %"
            run_cli("demo", "--output", dest)
            out = dest / "report"
            rows = read_rows(out)
            self.assertEqual(len(rows), 114)
            self.assertEqual(len({r["ID"] for r in rows}), 114)
            self.assertFalse(
                {r["音频指纹"] for r in rows if r["分包"] == "test"}
                & {
                    r["音频指纹"]
                    for r in rows
                    if r["分包"] == "train" and r["初判"] == "保留"
                }
            )
            self.assertTrue(
                all(
                    r["初判"] not in {"保留", "改标"}
                    for r in rows
                    if r["分包"] == "negative"
                )
            )
            samples = {Path(r["WAV相对路径"]).stem: r for r in rows}
            for name in ["test-copy", "duplicate", "clipped", "silence"]:
                self.assertEqual(samples[name]["初判"], "剔除", name)
            self.assertEqual(samples["bad-time"]["亚型"], "X0")
            self.assertEqual(samples["near-siren"]["建议归属"], "警笛声")
            self.assertEqual(samples["near-siren"]["初判"], "改标")
            index = json.loads((out / "data/catalog.js").read_text("utf8")[9:-1])
            self.assertEqual(index["refs"], 21)
            self.assertEqual(index["audioRoot"], "../input/")
            self.assertEqual(sum(g["n"] for g in index["groups"]), 114)
            for f in (
                "index.html",
                "audio.js",
                "actions.js",
                "guide.js",
                "desk.js",
                "summary.json",
                "分组概览.csv",
            ):
                self.assertTrue((out / f).is_file(), f)
            self.assertEqual(len(list((out / "spectra").glob("*.js"))), 9)

    def test_flat_input_and_resume(self):
        with tempfile.TemporaryDirectory() as t:
            src = Path(t) / "外部 音频#%"
            out = Path(t) / "报告"
            for i in range(7):
                write_clip(src / "铃声" / f"{i}.wav", synth("T4", i))
            (src / "铃声/0.txt").unlink()
            args = ("run", "--input", src, "--output", out)
            run_cli(*args)
            self.assertEqual(read_rows(out)[0]["亚型"], "X0")
            self.assertIn("复用 1 块", run_cli(*args).stdout)
            run_cli(*args, "--whole-file")
            self.assertNotEqual(read_rows(out)[0]["亚型"], "X0")
            index = json.loads((out / "data/catalog.js").read_text("utf8")[9:-1])
            self.assertTrue(index["audioRoot"].endswith("%23%25/"))
            self.assertEqual(index["refs"], 0)
            self.assertEqual(index["classes"], [0])

    def test_layouts(self):
        for train, test, negative in [
            ("train", "test", "negative"),
            ("训练集/正常", "测试集", "训练集/负样例"),
            ("80%", "20%", "negative"),
        ]:
            with tempfile.TemporaryDirectory() as t:
                src = Path(t)
                for part in (train, test, negative):
                    write_clip(src / part / "警笛声" / "测试.wav", synth("S2", 42))
                cats, parts, jobs = discover(src)
                self.assertEqual(cats, ["警笛声"])
                self.assertEqual(parts, [train, test, negative])
                self.assertEqual(len(jobs), 3)


if __name__ == "__main__":
    unittest.main()
