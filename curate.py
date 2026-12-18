"""Run with python curate.py demo, or see python curate.py run --help."""

import argparse
import os
from pathlib import Path

for name in (
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
):
    os.environ[name] = "1"


def main():
    p = argparse.ArgumentParser(
        description="Audio Event Curator · 离线声音事件清洗与分组复核"
    )
    sub = p.add_subparsers(dest="command", required=True)
    demo = sub.add_parser("demo", help="生成合成样例和复核台")
    demo.add_argument("--output", type=Path, default=Path("demo"))
    run = sub.add_parser("run", help="处理自己的 WAV 数据")
    run.add_argument("--input", required=True, type=Path, help="原始数据根目录")
    run.add_argument("--output", required=True, type=Path, help="独立输出目录")
    run.add_argument("--references", type=Path, help="可选，训练参考 CSV")
    run.add_argument(
        "--whole-file", action="store_true", help="无 TXT 时把整段当成有效事件"
    )
    run.add_argument(
        "--parts",
        nargs=3,
        metavar=("TRAIN", "TEST", "NEGATIVE"),
        help="分包相对目录，缺省填 -",
    )
    for cmd in (demo, run):
        cmd.add_argument(
            "--workers",
            type=int,
            default=min(os.cpu_count() or 1, 4),
            help="并行进程数",
        )
    args = p.parse_args()
    if args.workers < 1:
        p.error("--workers 必须为正整数")
    from curator.dataset import deduplicate, discover, extract
    from curator.grouping import Bank
    from curator.report import export

    if args.command == "demo":
        from curator.demo import generate

        source, out, refs = generate(args.output.resolve())
        whole = False
        parts = None
    else:
        source, out, refs = args.input.resolve(), args.output.resolve(), args.references
        whole = args.whole_file
        parts = [p if p != "-" else None for p in args.parts] if args.parts else None
    if source == out or source in out.parents or out in source.parents:
        p.error("输入和输出请使用两个互不嵌套的目录")
    marker = out / ".audio-curator"
    if out.exists() and any(out.iterdir()) and not marker.is_file():
        p.error("输出目录已有其他内容，请使用新目录")
    cats, parts, jobs = discover(source, parts)
    out.mkdir(exist_ok=True, parents=True)
    marker.write_text("1\n")
    print(
        f"{len(cats)} 类 · {sum(len(j[3]) for j in jobs)} 条 WAV · {args.workers} 进程",
        flush=True,
    )
    records = extract(source, out, jobs, args.workers, whole)
    deduplicate(records)
    bank = Bank(cats, records, out, refs)
    export(source, out, cats, parts, records, bank)


if __name__ == "__main__":
    main()
