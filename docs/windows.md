# Windows 部署和复核操作

[返回项目首页](../README.md)

## 解压后首次运行

选择 [下载 ZIP](https://github.com/lmk000615/audio-event-curator/archive/refs/heads/main.zip)，完整解压到一个可写目录。无需在分析机器上登录 GitHub。打开含有 `curate.py` 的文件夹，在地址栏输入 `powershell`。

```powershell
python --version
python -c "import struct; print(struct.calcsize('P')*8)"
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe curate.py demo --workers 2
Start-Process .\demo\report\index.html
```

推荐 Windows x64、64 位 Python 3.12，代码要求 Python 3.10 及以上。没有激活虚拟环境也能使用上面的命令。安装会遵循本机已配置的 pip 源。如果单位使用包镜像，可用单位提供的配置。无需访问公共模型站点，模型已放在 `models` 下。

先看「火警 → F2」。按 1、2、3 分别试听，左右方向键换批，空格停止。接着点「分组复核」，查看模拟放错目录的 S2。能看到频谱、听到声音、导出 CSV，即可换成自己的数据。

## 选择输入

命令中的 `--input` 指到包含分包的目录。程序检查各类目目录的直接子文件，配对同名 WAV 和 TXT。不要把输出放进输入，也不要让输出目录包含输入。未识别的嵌套文件夹不自动递归合并。

| 目录布局 | 训练 | 测试 | 负样例 |
| --- | --- | --- | --- |
| 中文分包 | 训练集/正常/类名 | 测试集/类名 | 训练集/负样例/类名 |
| 英文分包 | train/类名 | test/类名 | negative/类名 |
| 百分比分包 | 80%/类名 | 20%/类名 | negative/类名 |
| 只有训练 | 类名 | 无 | 无 |

```powershell
.\.venv\Scripts\python.exe curate.py run --input "D:\audio\dataset" --output "D:\audio\review" --workers 4
Start-Process "D:\audio\review\index.html"
```

若目录名不同，按训练、测试、负样例的顺序通过 `--parts` 指定。不存在的可选包用一个短横线占位。测试和负样例的类名需要在训练目录中存在。

```powershell
.\.venv\Scripts\python.exe curate.py run --input "D:\audio\dataset" --output "D:\audio\report-02" --parts "positive" "eval" - --workers 2
```

TXT 建议使用 UTF-8，程序兼容带 BOM 的 UTF-8 和 GB18030。每行按 **Tab** 分列，单位为秒，说明和次数可省略。多个事件按时间升序排列。

```text
0.40	1.15	间歇蜂鸣	1
1.80	2.45	间歇蜂鸣	1
```

只标注了整条音频时，可用 `--whole-file` 让没有 TXT 的录音按整段分析。此时没有段外背景，能量差显示不足。已有错误 TXT 不会被这一参数覆盖。默认缺标、短于六帧、越界、重叠或逆序的录音会隔离。音频解码失败时会报告具体文件，修正后可重跑。

## 参考样本

没有参考样本时，先运行一次，结合声学分支和试听确定一小批代表。可在 `初版清洗清单.csv` 复制 WAV 相对路径。将下面四列保存为 UTF-8 CSV，放在数据区。也可直接观察 `demo/references.csv`。

```csv
path,target,subtype,title
train/火警/F2-00.wav,火警,F2,高频分组蜂鸣
train/警笛声/S2-00.wav,警笛声,S2,往复尖峰滑音
```

- `path` 从 `--input` 开始，使用训练样本的实际相对路径。仅接受去重且通过基础质量检查的训练样本。
- `target` 是确认的目标目录名。一个亚型只能属于一个目标大类。
- `subtype` 使用大写字母开头，随后可含数字，总长度不超过 10。X、V、Z 前缀和 TX 保留给系统。新编号可用 A01、A02 等。
- `title` 为组名。使用内置编号时，类目与名称需和 [taxonomy.json](../curator/taxonomy.json) 一致。训练参考应覆盖多种录音条件。至少两种亚型才能训练 SVM，只有一个大类时没有跨类参考对照。

```powershell
.\.venv\Scripts\python.exe curate.py run --input "D:\audio\dataset" --output "D:\audio\review" --references "D:\audio\references.csv" --workers 4
```

用同一输出目录重跑，会复用未变化的特征块，重新计算聚类、初判和清单。输入文件名、大小、修改时间、标注和特征程序决定缓存是否可复用。如果复制工具保留了同尺寸文件的修改时间，建议另选新输出目录。更换数据集时也请用新目录。不要并发写入同一输出目录。

## 按组裁定

1. 选「训练 · 正常」和「分组复核」。改标建议与待审组按当前未裁定数量排序。点击某一项后，范围限定在原目录、亚型和状态。
2. 抽样后可点「整组」翻页。点频谱定位试听。点击「展开声学分支」可把来自不同原型的成员分开判断。
3. 「裁定本组」包含未展示的成员。「裁定筛选结果」影响所有可见气泡。「裁定整类」忽略当前状态和原因筛选，可能覆盖已有裁定。确认前查看条数。
4. 「采纳初判」会保留初判为待审的状态。确认某组可用时选择保留原类，或明确选择目标类和亚型。错误操作可撤销。
5. 切到「按当前归属」检查合并结果。在「导出与备份」保存训练候选 CSV 和裁定 JSON。备份与当前数据版本绑定。不要把含真实路径和标注的报告或备份提交到公共仓库。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| pip 找不到依赖 | 确认 64 位 Python 版本与包镜像中可用的 wheel。已测试版本见 [验证记录](method.md#合成验证)。 |
| 模型校验失败 | 重新解压完整 ZIP，对照 [模型校验值](../models/README.md)。 |
| 频谱正常，试听失败 | 原音频仍从输入目录读取。保持输入、输出相对关系，跨盘移动后重新生成网页。 |
| 找不到 data 或 spectra | 打开生成目录里的 `index.html`，不要单独复制 HTML，也不要直接打开仓库的 `web/index.html` 模板。 |
| 处理时内存占用高 | 先把 `--workers` 调到 1 或 2。每个进程加载一份模型，超长录音会增加时频矩阵占用。 |
| 所有组都是 Z 开头 | 当前没有匹配的已确认参考。先复听和命名，再添加参考 CSV。 |
