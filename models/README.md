# YAMNet ONNX

This distribution includes the unmodified `yamnet.onnx` binary published by [Audio Magic](https://huggingface.co/audiomagic/yamnet-onnx). The export is a TensorFlow SavedModel to ONNX conversion using tf2onnx, opset 15, of [Google YAMNet v1](https://www.kaggle.com/models/google/yamnet). Upstream architecture and code are available in [tensorflow/models](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet).

The [model card](https://huggingface.co/audiomagic/yamnet-onnx#licence) specifies Apache License 2.0. A copy is included in [LICENSE-2.0.txt](LICENSE-2.0.txt). The model license applies to the model. This repository does not claim authorship of the network or weights.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `yamnet.onnx` | 16,093,355 | `d3835ffbbd4a1bb3e777f0ca217b5007907f5171dd5d17c4236b95b2af8f908e` |

The runtime checks the digest before analysis. It sends a mono float32 waveform sampled at 16 kHz to ONNX Runtime's CPU provider. The application uses the 1,024-dimensional embeddings and the speech and music scores. No audio or features are sent to a remote service.
