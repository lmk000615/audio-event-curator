"""Wave I/O, event-aligned YAMNet pooling and interpretable spectral descriptors."""

import base64
import hashlib
import io
import math
import wave

import numpy as np
import onnxruntime as ort
from PIL import Image
from scipy import fft
from scipy import ndimage as nd

net = None
window = np.hanning(640).astype("f")


def init(model):
    global net, inp
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 1
    opt.inter_op_num_threads = 1
    opt.enable_mem_pattern = False
    opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
    net = ort.InferenceSession(
        str(model), sess_options=opt, providers=["CPUExecutionProvider"]
    )
    inp = net.get_inputs()[0].name


def unit(z):
    return z / (np.linalg.norm(z, axis=-1, keepdims=True) + 1e-10)


def annfile(p):
    a = []
    bad = []
    try:
        t = p.read_bytes()
        try:
            t = t.decode("utf-8-sig")
        except UnicodeDecodeError:
            t = t.decode("gb18030")
        for line in t.splitlines():
            if not line.strip() or "起始" in line:
                continue
            f = line.strip().split("\t")
            try:
                lo, hi = float(f[0]), float(f[1])
                if not math.isfinite(lo + hi):
                    raise ValueError("标注时间必须有限")
                a.append(
                    [
                        lo,
                        hi,
                        f[2].replace("\u200c", "").strip() if len(f) > 2 else "",
                        f[3].strip() if len(f) > 3 else "",
                    ]
                )
            except (IndexError, ValueError):
                bad.append("标注格式")
    except (OSError, UnicodeError):
        bad.append("标注缺失或乱码")
    if not a:
        bad.append("无有效区间")
    return a, bad


def wav(p):
    try:
        with wave.open(str(p), "rb") as a:
            rate = a.getframerate()
            ch = a.getnchannels()
            if a.getsampwidth() != 2:
                raise wave.Error("非16位")
            raw = a.readframes(a.getnframes())
        x = np.frombuffer(raw, "<i2").astype("f") / 32768
    except wave.Error:
        from scipy.io import wavfile

        rate, sig = wavfile.read(str(p))
        if not np.isfinite(sig).all():
            raise ValueError("浮点音频异常")
        raw = sig.tobytes()
        ch = sig.shape[1] if sig.ndim == 2 else 1
        x = sig.astype("f")
        if sig.dtype.kind == "i":
            x /= 2 ** (sig.dtype.itemsize * 8 - 1)
        if sig.dtype.kind == "u":
            x = (x - 128) / 128
    if ch != 1:
        x = x.reshape(-1, ch).mean(1)
    if rate != 16000:
        from scipy.signal import resample_poly

        x = resample_poly(x, 16000, rate)
    return x, hashlib.sha256(f"{rate}/{ch}/".encode() + raw).hexdigest()


def enc(x, mask):
    # time indices are in 10-ms steps. Use the crop offset when pooling, including for disjoint events.
    b = np.flatnonzero(mask)
    start = max(0, int(b[0]) - 5)
    stop = int(b[-1]) + 5
    sig = x[start * 160 : stop * 160]
    sc, em, _ = net.run(None, {inp: sig})
    ix = start + np.arange(len(em)) * 48
    cum = np.r_[0, mask.cumsum()]
    weights = cum[np.minimum(ix + 96, len(mask))] - cum[np.minimum(ix, len(mask))]
    if weights.sum() == 0:
        raise ValueError("窗口未覆盖")
    w = weights / weights.sum()
    yam = w @ em
    avg = w @ sc
    return (
        unit(yam),
        [
            round(float(v), 4)
            for v in (avg[0], avg[132], np.max(sc[weights >= min(24, max(weights)), 0]))
        ],
        int(avg.argmax()),
    )


def calc(x, ann, bad):
    dur = len(x) / 16000
    if dur <= 0:
        raise ValueError("空录音")
    clip = round(float(np.mean(np.abs(x) > 0.999)), 5)
    x -= x.mean()
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(x, 320), 640)[::160]
    P = np.abs(fft.rfft(frames * window, n=1024, axis=-1)) ** 2
    t = np.arange(len(P)) / 100
    mask = np.zeros(len(P), bool)
    bg = ~mask
    end = 0
    for lo, hi, *_ in ann:
        if lo < 0 or hi > dur + 0.06 or lo >= hi:
            bad.append("越界")
        if lo < end - 0.01:
            bad.append("重叠或逆序")
        end = hi
        mask |= (t >= lo) & (t <= hi)
        bg &= (t < lo - 0.1) | (t > hi + 0.1)
    if mask.sum() < 6:
        bad.append("时段过短")
        mask[:] = True
    yam, scores, top = enc(x, mask)
    if not np.any(yam):
        bad.append("空向量")
    # Peak-preserving display. Full recording, 0–8 kHz. JPEG tiles are packed into lazy-loaded local JS blocks.
    bins = P[:, :512].reshape(len(P), 256, 2).max(2)
    db = 10 * np.log10(np.maximum(bins, 1e-14))
    ref = np.percentile(db[:: max(1, len(db) // 300)], 99.98)
    im = Image.fromarray(
        np.uint8(np.clip((db.T[::-1] - ref + 60) * (255 / 62), 0, 255))
    )
    buf = io.BytesIO()
    im.resize((min(600, len(P)), 192), Image.Resampling.BILINEAR).save(
        buf, "JPEG", quality=82
    )
    a, b = np.flatnonzero(mask)[[0, -1]]
    # Fixed time grid only for texture and modulation, using the event span, not the length of the file.
    T = np.asarray(
        im.crop((int(a), 0, int(b) + 1, 256)).resize(
            (min(600, b - a + 1), 128), Image.Resampling.BILINEAR
        ),
        dtype="f",
    )[::-1].T
    T[:, :3] = 0
    X = (np.maximum(T - 110, 0) / 145) ** 2
    m = np.abs(fft.rfft(X - X.mean(0), n=1024, axis=0)).sum(1)
    freq = np.arange(len(m)) * len(X) / 1024 / max(0.05, (b - a) / 100)
    mod = nd.gaussian_filter1d(
        np.interp(np.geomspace(0.45, 28, 100), freq, m, right=0), 1.6
    )
    Y = X / (np.linalg.norm(X, axis=1, keepdims=True) + 0.03)
    texture = np.r_[np.percentile(Y, [65, 90, 97], axis=0).flatten(), Y.std(0)]
    P[:, :10] = 0
    E = 10 * np.log10(np.maximum(P.sum(1), 1e-14))
    delta = (
        round(float(np.percentile(E[mask], 75) - np.median(E[bg])), 1)
        if bg.sum() >= 20
        else None
    )
    Q = P[mask]
    peak = Q.max(1)
    tone = peak / (Q.sum(1) + 1e-12)
    active = E[mask] > np.percentile(E[mask], 90) - 17
    ton = round(float(np.median(tone[active])) * 100, 2)
    if peak.max() < 1.0e-10:
        bad.append("静音")
    pk = nd.maximum_filter1d(Q, 5, axis=1)
    z = unit(np.where((Q == pk) & (Q > 0.007 * peak[:, None]), Q**0.45, 0))
    fp = nd.gaussian_filter1d(z.mean(0), 1)
    avg = unit(nd.gaussian_filter1d(unit(Q**0.42), 1.1, axis=1)[:, ::2])
    d = avg - avg.mean(0)
    ac = fft.irfft(
        (np.abs(fft.rfft(d, n=fft.next_fast_len(len(d) * 2), axis=0)) ** 2).sum(1),
        n=fft.next_fast_len(len(d) * 2),
    )[: len(d)]
    lag = np.zeros(200)
    lag[: min(200, len(ac) - 1)] = ac[1:201] / max(ac[0], 1e-8)
    F = fft.rfft(z, n=1024, axis=1)
    motion = []
    for k in (3, 8, 16, 32, 64):
        if k >= len(z):
            motion.append(np.zeros(81))
            continue
        g = fft.irfft(np.einsum("ij,ij->j", F[k:], F[:-k].conj()) / (len(z) - k))
        motion.append(
            nd.gaussian_filter1d(np.r_[g[-120:], g[:123]].reshape(81, 3).sum(1), 0.75)
        )
    feat = np.concatenate(
        [
            unit(v) * math.sqrt(w)
            for v, w in [
                (fp, 0.28),
                (lag, 0.2),
                (np.concatenate(motion), 0.15),
                (mod, 0.17),
                (texture, 0.2),
            ]
        ]
        + [yam]
    ).astype("f")
    if not np.isfinite(feat).all():
        raise ValueError("无穷值")
    # descriptors for interpretable group names
    ridge = Q.argmax(1)[active].astype(float) * 15.625
    params = [
        round(fp.argmax() * 15.625),
        round(mask.sum() / 100, 2),
        *map(int, np.percentile(ridge, [10, 50, 90])),
        round(float(np.percentile(E[mask], 75)), 1),
    ]
    return (
        feat,
        base64.b64encode(buf.getvalue()).decode("ascii"),
        [round(dur, 4), delta, ton, clip, *scores, top, *params],
    )
