#!/usr/bin/env python3
"""Sinh notebook Colab SCAI_huan_luyen_AI.ipynb (nhúng sẵn scai_train.py).
Chạy lại sau mỗi lần sửa scai_train.py:  python3 ai_training/build_notebook.py"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = (HERE / "scai_train.py").read_text(encoding="utf-8")


def md(text):
    return {"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}


def code(text, hidden=False):
    meta = {"cellView": "form"} if hidden else {}
    return {"cell_type": "code", "metadata": meta, "execution_count": None, "outputs": [],
            "source": text.strip("\n").splitlines(keepends=True)}


cells = [
    md("""
# Smart Class AI – Huấn luyện AI điểm danh & phát hiện bạo lực học đường

Notebook này huấn luyện **2 mô hình nhận diện ảnh** cho trang **Giám sát AI** của website Smart Class AI:

| Mô hình | Nhãn | Dữ liệu |
|---|---|---|
| **A. Điểm danh khuôn mặt** | `chi_kien`, `gia_hung`, … (10 học sinh) + `nguoi_la` + `khong_co_ai` | Ảnh do nhóm tự chụp, **có đồng ý của học sinh/phụ huynh** |
| **B. Phát hiện bạo lực** | `bao_luc`, `binh_thuong` | Bộ dữ liệu công khai (Kaggle) + video nhóm **tự diễn** trong lớp |

**Cách dùng:** `Runtime ▸ Change runtime type ▸ T4 GPU`, sau đó chạy lần lượt từng ô (Shift + Enter).

Kết quả mỗi mô hình: thư mục `web_model/` (model.json + metadata.json + trọng số) để tải lên website, cùng `report.md`, `confusion.png` (ma trận nhầm lẫn) dùng cho **bảng thử nghiệm** trong báo cáo KHKT.

> ⚠ Quy tắc: không đưa ảnh khuôn mặt học sinh lên GitHub/Internet công khai. Dữ liệu chỉ để trong Google Drive riêng của nhóm.
"""),
    md("## 1. Cài đặt"),
    code("""
import subprocess, sys, tensorflow as tf
v = '.'.join(tf.__version__.split('.')[:2])
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', f'tf_keras~={v}.0', 'kagglehub', 'opencv-python-headless'], check=True)
print('TensorFlow', tf.__version__, '· GPU:', tf.config.list_physical_devices('GPU') or 'KHÔNG CÓ – vào Runtime ▸ Change runtime type ▸ T4 GPU')
"""),
    md("Ô dưới đây tạo file `scai_train.py` (công cụ huấn luyện). **Không cần sửa.**"),
    code("%%writefile scai_train.py\n" + SCRIPT, hidden=True),
    md("""
## 2. Kết nối Google Drive (nơi để dữ liệu)

Tạo trong Drive thư mục `SCAI_du_lieu` theo mẫu:

```
SCAI_du_lieu/
  diem_danh/
    chi_kien/      buoi1/*.jpg   buoi2/*.jpg   (hoặc video .mp4)
    gia_hung/      buoi1/*.jpg   ...
    ... (đủ 10 học sinh, tên thư mục đúng nhãn trên website)
    nguoi_la/      ảnh người khác lớp, giáo viên (có đồng ý)
    khong_co_ai/   ảnh lớp trống, bàn ghế, bảng
  bao_luc_tu_quay/
    bao_luc/       video nhóm diễn xô đẩy, giằng co (KHÔNG đánh thật)
    binh_thuong/   video học bình thường, đi lại, đùa nhẹ, giơ tay, ôm vai bạn
```
"""),
    code("""
from google.colab import drive
drive.mount('/content/drive')
ROOT = '/content/drive/MyDrive/SCAI_du_lieu'
!ls "$ROOT"
"""),
    md("""
## 3. Mô hình A – Điểm danh khuôn mặt

Mỗi học sinh nên có **≥ 150 ảnh, chụp ít nhất 3 buổi khác nhau** (sáng/chiều, đèn bật/tắt, đeo/không đeo kính, đứng gần/xa camera). Mỗi buổi 1 thư mục con để máy chia train/test công bằng.
"""),
    code("""
!python scai_train.py --data "$ROOT/diem_danh" --out /content/out_diem_danh --name diem_danh --epochs 12 --fine-tune-epochs 6
"""),
    code("""
from IPython.display import Image, Markdown, display
display(Markdown(open('/content/out_diem_danh/report.md', encoding='utf-8').read()))
display(Image('/content/out_diem_danh/confusion.png', width=640))
display(Image('/content/out_diem_danh/history.png', width=520))
"""),
    md("""
## 4. Mô hình B – Phát hiện bạo lực

**Bước 4.1** tải bộ dữ liệu công khai *Real Life Violence Situations* (≈ 2.000 video, đọc giấy phép trên trang Kaggle) và **gộp với video nhóm tự quay** (rất quan trọng: video ngoài đời khác rất nhiều so với góc camera trong lớp).
"""),
    code("""
import os, sys, shutil
from pathlib import Path
sys.path.insert(0, '.')
import scai_train
pub = scai_train.download_violence_dataset(Path('/content/kaggle'))
MERGED = Path('/content/bao_luc_gop')
shutil.rmtree(MERGED, ignore_errors=True)
for label, src_names in {'bao_luc': ['Violence'], 'binh_thuong': ['NonViolence']}.items():
    (MERGED / label).mkdir(parents=True, exist_ok=True)
    for n in src_names:
        src = next(c for c in pub.iterdir() if c.name.lower() == n.lower())
        os.symlink(src, MERGED / label / 'cong_khai')
    own = Path(ROOT) / 'bao_luc_tu_quay' / label
    if own.exists():
        os.symlink(own, MERGED / label / 'tu_quay')
        print(label, ': có video tự quay ✓')
    else:
        print(label, ': CHƯA có video tự quay – nên bổ sung để AI quen góc camera trong lớp')
"""),
    md("**Bước 4.2** huấn luyện (≈ 15–30 phút với GPU T4). Mỗi video lấy 8 khung hình; video dùng để kiểm tra không bao giờ xuất hiện khi học."),
    code("""
!python scai_train.py --data /content/bao_luc_gop --out /content/out_bao_luc --name bao_luc --epochs 10 --fine-tune-epochs 5 --frames-per-video 8
"""),
    code("""
display(Markdown(open('/content/out_bao_luc/report.md', encoding='utf-8').read()))
display(Image('/content/out_bao_luc/confusion.png', width=480))
display(Image('/content/out_bao_luc/history.png', width=520))
"""),
    md("""
## 5. Thử nhanh 1 ảnh / 1 video

Tải 1 ảnh hoặc video lên Colab (biểu tượng thư mục bên trái) rồi sửa đường dẫn.
"""),
    code("""
import os
os.environ['TF_USE_LEGACY_KERAS'] = '1'
import cv2, json, numpy as np, tf_keras as keras
def thu(model_dir, file, n=8):
    m = keras.models.load_model(f'{model_dir}/model.h5')
    meta = json.load(open(f'{model_dir}/web_model/metadata.json'))
    cap = cv2.VideoCapture(file); total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1)
    xs = []
    for i in range(n if total > 1 else 1):
        if total > 1: cap.set(cv2.CAP_PROP_POS_FRAMES, int((i + .5) * total / n))
        ok, f = cap.read()
        if not ok: break
        f = cv2.cvtColor(scai_train.center_square(f), cv2.COLOR_BGR2RGB)
        xs.append(cv2.resize(f, (meta['imageSize'],) * 2).astype('float32') / 127.5 - 1)
    p = m.predict(np.stack(xs), verbose=0).mean(0)
    for l, v in sorted(zip(meta['labels'], p), key=lambda t: -t[1]): print(f'{l:14s} {v*100:5.1f}%')
thu('/content/out_bao_luc', '/content/thu.mp4')
"""),
    md("""
## 6. Tải mô hình về và đưa lên website

Chạy ô dưới để tải `*.zip`. Sau đó (xem `ai_training/README_HUAN_LUYEN.md`):

* **Mô hình bạo lực**: giải nén vào `worker/public/models/bao-luc/` rồi deploy Worker. Trên trang **Giám sát AI ▸ Phát hiện bạo lực**, nhập link `/models/bao-luc/`.
* **Mô hình điểm danh**: là dữ liệu sinh trắc học – **không** đưa lên GitHub. Dùng Teachable Machine (link riêng) hoặc giải nén vào `worker/public/models/diem-danh/` (thư mục này đã được .gitignore) rồi deploy.

Đồng thời lưu `report.md`, `confusion.png`, `history.png` để đưa vào báo cáo KHKT.
"""),
    code("""
import shutil
from google.colab import files
for name in ['out_diem_danh', 'out_bao_luc']:
    d = f'/content/{name}'
    if os.path.exists(d):
        shutil.make_archive(f'/content/{name}_web_model', 'zip', f'{d}/web_model')
        for f in ['report.md', 'confusion.png', 'history.png']:
            shutil.copy(f'{d}/{f}', f'/content/{name}_{f}')
            files.download(f'/content/{name}_{f}')
        files.download(f'/content/{name}_web_model.zip')
"""),
]

nb = {"nbformat": 4, "nbformat_minor": 5,
      "metadata": {"colab": {"provenance": [], "gpuType": "T4"}, "accelerator": "GPU",
                   "kernelspec": {"name": "python3", "display_name": "Python 3"}, "language_info": {"name": "python"}},
      "cells": cells}
out = HERE / "SCAI_huan_luyen_AI.ipynb"
out.write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")
print("Đã ghi", out)
