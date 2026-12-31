#!/usr/bin/env python3
"""Smart Class AI – huấn luyện mô hình nhận diện ảnh cho trang "Giám sát AI".

Dùng chung cho 2 bài toán:
  1. Điểm danh khuôn mặt: mỗi học sinh 1 thư mục (tên thư mục = nhãn, ví dụ chi_kien) + thư mục nguoi_la / khong_co_ai.
  2. Phát hiện bạo lực:    thư mục bao_luc và binh_thuong (video .mp4/.avi hoặc ảnh .jpg/.png).

Cấu trúc dữ liệu (DATA_DIR):
    DATA_DIR/<nhãn>/<buổi quay>/*.jpg        ← nên chia theo buổi quay để tách train/test công bằng
    DATA_DIR/<nhãn>/*.mp4                     ← mỗi video là 1 nhóm, lấy nhiều khung hình
Ảnh cùng một nhóm (cùng buổi quay / cùng video) chỉ nằm ở MỘT phần train hoặc test,
tránh "học thuộc" khung hình gần giống nhau rồi báo độ chính xác ảo.

Kết quả (OUT_DIR):
    web_model/model.json, web_model/group1-shard1of1.bin, web_model/metadata.json  ← tải lên web
    model.h5, report.md, confusion.png, history.png

Tiền xử lý giống hệt trình duyệt (giam-sat.js) và Teachable Machine:
    cắt vuông ở giữa → 224×224 → chuẩn hóa về [-1, 1].

Chạy trên Google Colab (khuyên dùng, có GPU miễn phí) hoặc máy tính:
    python scai_train.py --data DATA_DIR --out OUT_DIR --epochs 10
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

os.environ.setdefault("TF_USE_LEGACY_KERAS", "1")  # Keras 2: định dạng TensorFlow.js đọc được
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
VIDEO_EXT = {".mp4", ".avi", ".mov", ".mkv", ".webm", ".mpg", ".mpeg"}
LABEL_RE = re.compile(r"^[a-z_]{1,48}$")

# Tên thư mục của bộ dữ liệu công khai → nhãn của Smart Class AI
DEFAULT_ALIASES = {
    "violence": "bao_luc", "fight": "bao_luc", "fights": "bao_luc", "fighting": "bao_luc",
    "nonviolence": "binh_thuong", "non_violence": "binh_thuong", "non-violence": "binh_thuong",
    "nonfight": "binh_thuong", "nonfights": "binh_thuong", "non_fight": "binh_thuong", "normal": "binh_thuong",
}


def normalize_label(name: str, aliases: dict[str, str] | None = None) -> str:
    key = name.strip().lower()
    if aliases and key in aliases:
        return aliases[key]
    key = re.sub(r"[\s\-]+", "_", key)
    if aliases and key in aliases:
        return aliases[key]
    return key


# --------------------------------------------------------------------------- dữ liệu
def center_square(img):
    h, w = img.shape[:2]
    s = min(h, w)
    y, x = (h - s) // 2, (w - s) // 2
    return img[y:y + s, x:x + s]


def extract_video_frames(video: Path, out_dir: Path, n_frames: int, size: int) -> list[Path]:
    """Lấy n_frames khung hình rải đều trong video, cắt vuông, lưu JPEG (có bộ nhớ đệm)."""
    import cv2
    tag = hashlib.sha1(str(video.resolve()).encode()).hexdigest()[:10]
    done = sorted(out_dir.glob(f"{tag}_*.jpg"))
    if len(done) >= n_frames:
        return done[:n_frames]
    out_dir.mkdir(parents=True, exist_ok=True)
    cap = cv2.VideoCapture(str(video))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    idx = [int((i + 0.5) * total / n_frames) for i in range(n_frames)] if total > 0 else list(range(n_frames))
    paths = []
    for k, i in enumerate(idx):
        if total > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        frame = cv2.resize(center_square(frame), (size, size), interpolation=cv2.INTER_AREA)
        p = out_dir / f"{tag}_{k:02d}.jpg"
        cv2.imwrite(str(p), frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
        paths.append(p)
    cap.release()
    return paths


def collect(data_dir: Path, cache_dir: Path, frames_per_video: int, size: int,
            aliases: dict[str, str] | None = None, max_per_class: int | None = None, seed: int = 42):
    """Trả về (labels, items) với items = [(đường_dẫn_ảnh, chỉ_số_nhãn, mã_nhóm)]."""
    class_dirs = sorted(d for d in data_dir.iterdir() if d.is_dir() and not d.name.startswith("."))
    if not class_dirs:
        raise SystemExit(f"Không thấy thư mục nhãn nào trong {data_dir}")
    by_label: dict[str, list[tuple[Path, str]]] = defaultdict(list)
    for cdir in class_dirs:
        label = normalize_label(cdir.name, aliases)
        if not LABEL_RE.match(label):
            raise SystemExit(f"Tên nhãn '{cdir.name}' → '{label}' không hợp lệ. Chỉ dùng chữ thường không dấu và dấu gạch dưới, ví dụ chi_kien, bao_luc.")
        # os.walk(followlinks=True): đọc được cả thư mục liên kết (gộp dữ liệu công khai + tự quay)
        files = sorted(Path(r) / n for r, _, fs in os.walk(cdir, followlinks=True) for n in fs)
        for f in files:
            ext = f.suffix.lower()
            rel_parent = f.parent.relative_to(cdir)
            if ext in VIDEO_EXT:
                group = f"{label}/{f.relative_to(cdir)}"
                for p in extract_video_frames(f, cache_dir / label, frames_per_video, size):
                    by_label[label].append((p, group))
            elif ext in IMAGE_EXT:
                group = f"{label}/{rel_parent}" if str(rel_parent) != "." else f"{label}/{f.stem}"
                by_label[label].append((f, group))
    labels = sorted(by_label)
    if len(labels) < 2:
        raise SystemExit("Cần ít nhất 2 nhãn có dữ liệu (ví dụ bao_luc và binh_thuong).")
    rng = random.Random(seed)
    items = []
    for i, label in enumerate(labels):
        rows = by_label[label]
        if max_per_class and len(rows) > max_per_class:
            # giữ nguyên nhóm: chọn ngẫu nhiên các nhóm cho đến khi đủ số ảnh
            groups = defaultdict(list)
            for p, g in rows:
                groups[g].append(p)
            keys = list(groups)
            rng.shuffle(keys)
            rows = []
            for g in keys:
                if len(rows) >= max_per_class:
                    break
                rows += [(p, g) for p in groups[g]]
        items += [(p, i, g) for p, g in rows]
    return labels, items


def split_by_group(items, test_frac=0.2, val_frac=0.1, seed=42):
    """Chia train/val/test theo nhóm (buổi quay / video), cân bằng theo nhãn."""
    rng = random.Random(seed)
    groups_by_label = defaultdict(set)
    for _, y, g in items:
        groups_by_label[y].add(g)
    role = {}
    for y, groups in groups_by_label.items():
        gs = sorted(groups)
        rng.shuffle(gs)
        n = len(gs)
        n_test = max(1, round(n * test_frac)) if n >= 3 else (1 if n == 2 else 0)
        n_val = max(1, round(n * val_frac)) if n - n_test >= 3 else 0
        for k, g in enumerate(gs):
            role[g] = "test" if k < n_test else "val" if k < n_test + n_val else "train"
    out = {"train": [], "val": [], "test": []}
    for it in items:
        out[role[it[2]]].append(it)
    if not out["val"]:  # quá ít nhóm: lấy 10% ảnh train làm val (chấp nhận rò rỉ nhẹ, có cảnh báo)
        rng.shuffle(out["train"])
        k = max(1, len(out["train"]) // 10)
        out["val"], out["train"] = out["train"][:k], out["train"][k:]
        print("⚠ Quá ít buổi quay/video để tách tập kiểm định riêng – nên quay thêm nhiều buổi khác nhau.")
    return out


# --------------------------------------------------------------------------- mô hình
def tf_modules():
    import tensorflow as tf
    try:
        import tf_keras as keras  # Keras 2 (TF ≥ 2.16)
    except ImportError:  # TF ≤ 2.15
        keras = tf.keras
    return tf, keras


def make_dataset(tf, rows, size, batch, training):
    paths = [str(p) for p, _, _ in rows]
    ys = [y for _, y, _ in rows]

    def load(path, y):
        img = tf.io.decode_image(tf.io.read_file(path), channels=3, expand_animations=False)
        shape = tf.shape(img)
        s = tf.minimum(shape[0], shape[1])
        img = tf.image.crop_to_bounding_box(img, (shape[0] - s) // 2, (shape[1] - s) // 2, s, s)
        img = tf.image.resize(img, (size, size), method="bilinear")
        return img, y

    def augment(img, y):
        img = tf.image.random_flip_left_right(img)
        img = tf.image.random_brightness(img, 40.0)
        img = tf.image.random_contrast(img, 0.75, 1.25)
        img = tf.image.random_saturation(img, 0.8, 1.2)
        # phóng to/thu nhỏ nhẹ (camera đặt xa/gần khác nhau)
        scale = tf.random.uniform([], 0.85, 1.0)
        crop = tf.cast(scale * size, tf.int32)
        img = tf.image.random_crop(img, (crop, crop, 3))
        img = tf.image.resize(img, (size, size))
        return tf.clip_by_value(img, 0.0, 255.0), y

    def norm(img, y):
        return img / 127.5 - 1.0, y  # giống trình duyệt: [-1, 1]

    ds = tf.data.Dataset.from_tensor_slices((paths, ys))
    if training:
        ds = ds.shuffle(len(paths), reshuffle_each_iteration=True)
    ds = ds.map(load, num_parallel_calls=tf.data.AUTOTUNE)
    if training:
        ds = ds.map(augment, num_parallel_calls=tf.data.AUTOTUNE)
    return ds.map(norm, num_parallel_calls=tf.data.AUTOTUNE).batch(batch).prefetch(tf.data.AUTOTUNE)


def build_model(keras, n_classes, size, alpha, weights="imagenet"):
    base = keras.applications.MobileNetV2(input_shape=(size, size, 3), alpha=alpha, include_top=False,
                                          weights=weights, pooling="avg")
    base.trainable = False
    x = keras.layers.Dropout(0.3, name="scai_dropout")(base.output)
    out = keras.layers.Dense(n_classes, activation="softmax", name="scai_head")(x)
    return keras.Model(base.input, out, name="scai_mobilenetv2"), base


def train(args):
    tf, keras = tf_modules()
    tf.random.set_seed(args.seed)
    data_dir, out = Path(args.data), Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    aliases = dict(DEFAULT_ALIASES)
    for pair in args.alias or []:
        k, _, v = pair.partition("=")
        aliases[k.strip().lower()] = v.strip()
    labels, items = collect(data_dir, out / "_frames", args.frames_per_video, args.size, aliases, args.max_per_class, args.seed)
    parts = split_by_group(items, args.test_frac, args.val_frac, args.seed)
    print("Nhãn:", labels)
    for k, rows in parts.items():
        c = Counter(labels[y] for _, y, _ in rows)
        print(f"  {k:5s}: {len(rows):5d} ảnh, {len({g for *_, g in rows}):4d} nhóm  {dict(c)}")
    if not parts["test"]:
        print("⚠ Không đủ nhóm để có tập kiểm tra riêng – kết quả đánh giá sẽ không đáng tin.")

    ds_train = make_dataset(tf, parts["train"], args.size, args.batch, True)
    ds_val = make_dataset(tf, parts["val"], args.size, args.batch, False)
    counts = Counter(y for _, y, _ in parts["train"])
    total = sum(counts.values())
    class_weight = {i: total / (len(labels) * max(1, counts.get(i, 0))) for i in range(len(labels))}

    model, base = build_model(keras, len(labels), args.size, args.alpha, None if args.no_pretrained else "imagenet")
    cb = [keras.callbacks.EarlyStopping(monitor="val_accuracy", patience=4, restore_best_weights=True)]
    model.compile(optimizer=keras.optimizers.Adam(1e-3), loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    t0 = time.time()
    h1 = model.fit(ds_train, validation_data=ds_val, epochs=args.epochs, class_weight=class_weight, callbacks=cb, verbose=2)
    hist = {k: list(v) for k, v in h1.history.items()}
    if args.fine_tune_epochs > 0:
        base.trainable = True
        for layer in base.layers[:-args.fine_tune_layers]:
            layer.trainable = False
        for layer in base.layers:  # giữ BatchNorm cố định khi tinh chỉnh với ít dữ liệu
            if isinstance(layer, keras.layers.BatchNormalization):
                layer.trainable = False
        model.compile(optimizer=keras.optimizers.Adam(1e-5), loss="sparse_categorical_crossentropy", metrics=["accuracy"])
        h2 = model.fit(ds_train, validation_data=ds_val, epochs=args.fine_tune_epochs, class_weight=class_weight, callbacks=cb, verbose=2)
        for k, v in h2.history.items():
            hist.setdefault(k, []).extend(v)
    train_s = time.time() - t0

    model.save(out / "model.h5")
    export_tfjs(model, labels, args.size, out / "web_model", args.name)
    report = evaluate(tf, model, labels, parts, args, out, hist, train_s)
    print(report)
    print(f"\n✓ Xong. Mô hình web: {out / 'web_model'}  ·  Báo cáo: {out / 'report.md'}")
    return out


# --------------------------------------------------------------------------- đánh giá
def evaluate(tf, model, labels, parts, args, out, hist, train_s):
    import numpy as np
    rows = parts["test"] or parts["val"]
    name = "test" if parts["test"] else "val (không có tập test riêng!)"
    ds = make_dataset(tf, rows, args.size, args.batch, False)
    t0 = time.time()
    probs = model.predict(ds, verbose=0)
    ms_per_img = (time.time() - t0) * 1000 / max(1, len(rows))
    y_true = np.array([y for _, y, _ in rows])
    y_pred = probs.argmax(1)
    n = len(labels)
    cm = np.zeros((n, n), dtype=int)
    for t, p in zip(y_true, y_pred):
        cm[t, p] += 1
    acc = float((y_true == y_pred).mean()) if len(rows) else 0.0

    # theo nhóm (video / buổi quay): trung bình xác suất các khung → giống bộ lọc thời gian trên web
    gp = defaultdict(list)
    gt = {}
    for (_, y, g), pr in zip(rows, probs):
        gp[g].append(pr)
        gt[g] = y
    g_ok = sum(int(np.mean(v, 0).argmax() == gt[g]) for g, v in gp.items())
    g_acc = g_ok / max(1, len(gp))

    lines = [f"# Báo cáo huấn luyện – {args.name}", "",
             f"- Thời điểm: {time.strftime('%Y-%m-%d %H:%M')}",
             f"- Nhãn: {', '.join(labels)}",
             f"- Ảnh huấn luyện / kiểm định / kiểm tra: {len(parts['train'])} / {len(parts['val'])} / {len(parts['test'])}",
             f"- Mô hình: MobileNetV2 alpha={args.alpha}, ảnh {args.size}×{args.size}, {args.epochs}+{args.fine_tune_epochs} epoch, {train_s/60:.1f} phút",
             f"- Tập đánh giá: {name}", "",
             "## Kết quả", "",
             f"- **Độ chính xác từng khung hình: {acc*100:.1f}%** ({int((y_true == y_pred).sum())}/{len(rows)})",
             f"- **Độ chính xác theo video/buổi quay (trung bình nhiều khung): {g_acc*100:.1f}%** ({g_ok}/{len(gp)})",
             f"- Thời gian suy luận trên máy huấn luyện: {ms_per_img:.1f} ms/ảnh", "",
             "| Nhãn | Precision | Recall | F1 | Số ảnh |", "|---|---|---|---|---|"]
    for i, l in enumerate(labels):
        tp = cm[i, i]
        prec = tp / cm[:, i].sum() if cm[:, i].sum() else 0
        rec = tp / cm[i].sum() if cm[i].sum() else 0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0
        lines.append(f"| {l} | {prec*100:.1f}% | {rec*100:.1f}% | {f1*100:.1f}% | {int(cm[i].sum())} |")
    lines += ["", "## Ma trận nhầm lẫn (hàng = thật, cột = AI đoán)", "",
              "| | " + " | ".join(labels) + " |", "|---" * (n + 1) + "|"]
    for i, l in enumerate(labels):
        lines.append(f"| **{l}** | " + " | ".join(str(int(v)) for v in cm[i]) + " |")
    if "bao_luc" in labels and "binh_thuong" in labels:
        b, s = labels.index("bao_luc"), labels.index("binh_thuong")
        miss = cm[b, s] / max(1, cm[b].sum())
        false_alarm = cm[s, b] / max(1, cm[s].sum())
        lines += ["", f"- Bỏ sót bạo lực (bạo lực → bình thường): **{miss*100:.1f}%**",
                  f"- Báo động giả (bình thường → bạo lực): **{false_alarm*100:.1f}%**"]
    lines += ["", "> Kết quả trên ảnh kiểm tra tách riêng theo buổi quay/video. Cần thử thêm trong lớp thật",
              "> (ánh sáng, góc camera, học sinh khác) và ghi vào bảng thử nghiệm của báo cáo KHKT.", ""]
    report = "\n".join(lines)
    (out / "report.md").write_text(report, encoding="utf-8")
    (out / "metrics.json").write_text(json.dumps({"labels": labels, "frame_accuracy": acc, "group_accuracy": g_acc,
                                                   "confusion": cm.tolist(), "ms_per_image": ms_per_img}, indent=1), encoding="utf-8")
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(1.2 + 0.7 * n, 1 + 0.6 * n))
        ax.imshow(cm, cmap="Blues")
        ax.set_xticks(range(n), labels, rotation=45, ha="right")
        ax.set_yticks(range(n), labels)
        ax.set_xlabel("AI dự đoán")
        ax.set_ylabel("Thực tế")
        for i in range(n):
            for j in range(n):
                ax.text(j, i, int(cm[i, j]), ha="center", va="center", color="white" if cm[i, j] > cm.max() / 2 else "black")
        ax.set_title(f"Ma trận nhầm lẫn – {args.name}")
        fig.tight_layout()
        fig.savefig(out / "confusion.png", dpi=150)
        plt.close(fig)
        fig, ax = plt.subplots(figsize=(6, 3.5))
        for k, lab in (("accuracy", "train"), ("val_accuracy", "kiểm định")):
            if k in hist:
                ax.plot(range(1, len(hist[k]) + 1), hist[k], label=lab)
        ax.set_xlabel("Epoch")
        ax.set_ylabel("Độ chính xác")
        ax.set_ylim(0, 1.02)
        ax.grid(alpha=.3)
        ax.legend()
        fig.tight_layout()
        fig.savefig(out / "history.png", dpi=150)
        plt.close(fig)
    except Exception as e:  # biểu đồ không bắt buộc
        print("Không vẽ được biểu đồ:", e)
    return report


# --------------------------------------------------------------------------- xuất TensorFlow.js
def export_tfjs(model, labels, size, out_dir: Path, name="scai"):
    """Ghi model.json (layers-model) + 1 file trọng số, đúng định dạng tf.loadLayersModel,
    không cần cài gói tensorflowjs (gói này hay xung đột phiên bản trên Colab)."""
    import numpy as np
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        import tf_keras as keras
        kver = keras.__version__
    except ImportError:
        import tensorflow as tf
        kver = tf.keras.__version__
    specs, blobs, seen = [], [], set()
    for w in model.weights:
        wname = w.name.split(":")[0]
        if wname in seen:
            raise RuntimeError(f"Trùng tên trọng số {wname}")
        seen.add(wname)
        arr = np.asarray(w.numpy(), dtype=np.float32)
        specs.append({"name": wname, "shape": list(arr.shape), "dtype": "float32"})
        blobs.append(arr.tobytes(order="C"))
    (out_dir / "group1-shard1of1.bin").write_bytes(b"".join(blobs))
    model_json = {"format": "layers-model", "generatedBy": f"keras v{kver}", "convertedBy": "scai_train.py",
                  "modelTopology": {"keras_version": kver, "backend": "tensorflow", "model_config": json.loads(model.to_json())},
                  "weightsManifest": [{"paths": ["group1-shard1of1.bin"], "weights": specs}]}
    (out_dir / "model.json").write_text(json.dumps(model_json), encoding="utf-8")
    meta = {"labels": labels, "imageSize": size, "modelName": name, "packageName": "Smart Class AI",
            "timeStamp": time.strftime("%Y-%m-%dT%H:%M:%S"), "preprocess": "center-crop, resize, x/127.5-1"}
    (out_dir / "metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    mb = (out_dir / "group1-shard1of1.bin").stat().st_size / 1e6
    print(f"Đã xuất TensorFlow.js: {out_dir} ({mb:.1f} MB)")


# --------------------------------------------------------------------------- tải bộ dữ liệu công khai
def download_violence_dataset(dest: Path) -> Path:
    """Real Life Violence Situations (Kaggle, 1000 video bạo lực + 1000 video bình thường).
    Dùng cho mục đích nghiên cứu/giáo dục; xem giấy phép trên trang Kaggle trước khi dùng."""
    import kagglehub
    path = Path(kagglehub.dataset_download("mohamedmustafa/real-life-violence-situations-dataset"))
    # tìm thư mục chứa Violence/ và NonViolence/
    for d in [path, *path.rglob("*")]:
        if d.is_dir() and {c.name.lower() for c in d.iterdir() if c.is_dir()} >= {"violence", "nonviolence"}:
            print("Bộ dữ liệu ở:", d)
            return d
    raise SystemExit(f"Không tìm thấy thư mục Violence/NonViolence trong {path}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", help="thư mục dữ liệu (mỗi nhãn 1 thư mục con)")
    ap.add_argument("--out", required=True, help="thư mục kết quả")
    ap.add_argument("--name", default="scai", help="tên mô hình, ví dụ diem_danh hoặc bao_luc")
    ap.add_argument("--download-violence", action="store_true", help="tự tải bộ Real Life Violence Situations (Kaggle)")
    ap.add_argument("--alias", action="append", help="đổi tên thư mục → nhãn, ví dụ --alias Violence=bao_luc")
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--alpha", type=float, default=0.5, help="độ rộng MobileNetV2 (0.35 nhanh, 1.0 chính xác hơn)")
    ap.add_argument("--epochs", type=int, default=10)
    ap.add_argument("--fine-tune-epochs", type=int, default=5)
    ap.add_argument("--fine-tune-layers", type=int, default=30)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--frames-per-video", type=int, default=8)
    ap.add_argument("--max-per-class", type=int, default=None)
    ap.add_argument("--test-frac", type=float, default=0.2)
    ap.add_argument("--val-frac", type=float, default=0.1)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--no-pretrained", action="store_true", help="không tải trọng số ImageNet (chỉ để chạy thử)")
    args = ap.parse_args(argv)
    if args.download_violence:
        args.data = str(download_violence_dataset(Path(args.out) / "_download"))
    if not args.data:
        ap.error("cần --data hoặc --download-violence")
    return train(args)


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
