# Audio Event Curator · 声音事件数据清洗与复核

**把逐条听音变成按声型做决定。** 为声音事件检测（SED）准备训练数据，在本地发现类内亚型、排查错标和跨包重复，再用可播放的频谱对照做批量裁定。

Offline dataset curation for sound event detection. Cluster acoustic subtypes, compare aligned spectrograms and export traceable, human-reviewed training manifests.

[下载工程 ZIP](https://github.com/lmk000615/audio-event-curator/archive/refs/heads/main.zip) · [Windows 部署与数据格式](docs/windows.md) · [算法与局限](docs/method.md) · [模型来源](models/README.md)

![复核台中由合成波形生成的气泡图和三条时间对齐频谱](docs/review.png)

> **试一个例子**　演示数据把一条持续往复滑音放进火警目录。点「分组复核」找到 S2，听它的上滑和回落，再与「警笛声」里的 S2 比较。如果两者应归一类，选「裁定本组 → 整组改标」。导出前可以检查同一亚型编号是否落入多个类目。

## 为什么按组复核

火警目录可能同时有高频分组蜂鸣、间歇谐波、滑音，还可能混入车辆警笛。只看文件名看不出区别。如果错误标签已经成批出现，仅看类内相似度也可能对错误分组给出高分。

这个项目源于一个 **17 类、近 20 万条录音** 的数据整理任务。工程里有两个分开的判断。

- **音型像什么**　从标注时段提取频谱形态和 YAMNet 表征。结合类内聚类、最近外类和可选的已确认参考，给出分组和归属建议。
- **这条录音能不能用**　检查标注、削波、近静音、语音干扰、背景对比与音频重复。即使属于同一声型，录音质量也可能不同。

原型的处理规模用于说明设计背景。仓库里的样例均由数学波形生成。公开版会按新数据重新拟合，不依赖原项目的音频、特征库或中心编号。

## 快速开始

Windows x64、Python 3.12、CPU 即可。在解压后的工程目录打开 PowerShell。安装命令沿用本机 pip 源配置。模型随仓库提供，分析和试听均可离线运行。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe curate.py demo --workers 2
Start-Process .\demo\report\index.html
```

打开后点击气泡。圆面积对应录音数，扇区对应处置状态。首批选取类内相似度最高、中位和靠近低端的样本。可顺序试听、换一批、翻看整组或展开声学分支。演示可以反复生成。

## 换成自己的数据

```text
dataset/
├── 训练集/
│   ├── 正常/
│   │   ├── 火警/       a.wav  a.txt
│   │   └── 警笛声/     b.wav  b.txt
│   └── 负样例/         按类目分目录，可选
└── 测试集/             按类目分目录，可选
```

TXT 每行一个区间，以制表符分隔开始秒、结束秒、说明、次数。后两列可省略。支持多区间，也支持 `train/test/negative`、`80%/20%` 和只按类目存放的目录。

```powershell
.\.venv\Scripts\python.exe curate.py run --input "D:\dataset" --output "D:\review" --workers 4
Start-Process "D:\review\index.html"
```

- 只有 WAV 并且文件本身就是事件时，增加 `--whole-file`。默认将缺失标注的录音标为待审。
- 已有少量已确认的训练样本时，用 `--references` 提供[参考 CSV](docs/windows.md#参考样本)。没有参考时，先按声学分支分组，跨类线索留待人工确认。
- 17 类预设提供可选的语义名称。其他类目也能聚类。`Z` 开头为当前数据拟合的临时编号，不能跨批次直接复用。

## 工作流程

```mermaid
flowchart LR
    A[WAV + TXT] --> B[分包检查与区间对齐]
    B --> C[频谱形态 1730 维]
    B --> D[YAMNet 1024 维]
    C --> E[加权余弦表征]
    D --> E
    E --> F[训练包去重后拟合中心]
    F --> G[类内与跨类比对]
    R[可选参考样本] --> G
    B --> H[标注与录音质量检查]
    H --> I[气泡分组复核]
    G --> I
    I --> J[训练候选 CSV 和裁定 JSON]
```

| 工程选择 | 解决的问题 |
| --- | --- |
| 65% 谱形 + 35% YAMNet | 同为警报的声音，节奏、谐波和滑音走向可以很不同 |
| 按标注重叠帧数聚合窗口 | 同一个事件在不同录音中的起点、时长和背景占比会变 |
| MiniBatch K-Means → 平均连接层次聚类 | 在小簇中心上做层次合并，避开全量样本的两两距离矩阵 |
| 训练、测试、负例隔离 | 训练前隔离与测试完全相同的音频，负例保留易混对照身份 |
| 静态 HTML 和按需加载 | 无需 Web 服务、数据库、外部 CDN 或在线推理接口 |

## 从复核到训练清单

**候选导出规则**　初判保留项和人工确认的改标项可以进入训练候选。硬性异常、完全重复、测试录音和训练负例仍被隔离。项目只改变清单，不搬动或删除原始 WAV/TXT。

| 产物 | 用途 |
| --- | --- |
| `index.html` | 气泡图、频谱、批量裁定与方法页 |
| `分组概览.csv` | 按原目录、分包、亚型查看初判数量 |
| `初版清洗清单.csv` | 逐条查看初判、路径、参考编号、指纹和依据 |
| `summary.json` | 统计处理规模与候选跨测试重复 |
| 网页「导出与备份」 | 导出当前清单、训练候选和可恢复的裁定 JSON |

网页通过相对位置读取录音，移动时请保留输入和输出的相对关系。换电脑或重跑前先导出裁定 JSON。输出目录含原始路径、标注和频谱，按数据本身的访问要求保管。

## 可复现验证

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

演示生成 **114 条** 合成 WAV，包含 90 条训练、21 条测试、3 条负例。测试逐项核对预设错标、跨包复制、包内复制、削波、静音、越界标注、非零时间偏移和缓存复用。详见[验证方法与结果](docs/method.md#合成验证)。这些检查不代表真实数据上的准确率或误报率。

## 项目结构

- [curator/acoustics.py](curator/acoustics.py) 解码、时频特征和 YAMNet 窗口聚合
- [curator/dataset.py](curator/dataset.py) 数据布局、指纹、并发提取和断点复用
- [curator/grouping.py](curator/grouping.py) 原型拟合、参考分类器与处置规则
- [curator/report.py](curator/report.py) 清单、索引和静态站点生成
- [web/](web/) 纯前端复核、试听、撤销、冲突提示和导出
- [tests/](tests/) 可复现的功能与回归测试

第三方 YAMNet ONNX 模型由 Google YAMNet 转换而来，模型使用 Apache 2.0 许可。出处、校验值和许可证见 [models/](models/README.md)。
