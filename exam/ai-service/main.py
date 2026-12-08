"""
ExamGuard AI Service - Phát hiện điện thoại bằng YOLO26 (exam/yolo26n.pt)
Chạy qua FastAPI + Uvicorn trên cổng 8000.
Frontend ưu tiên gọi dịch vụ này qua Node.js proxy (/api/ai/detect-phone),
và tự động dự phòng sang COCO-SSD trình duyệt nếu dịch vụ này tắt.
"""

import base64
import io
import os
import time
from typing import List, Optional

from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel
from ultralytics import YOLO

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_MODEL_PATH = os.path.abspath(os.path.join(APP_DIR, "..", "yolo26n.pt"))
MODEL_PATH = os.environ.get("YOLO_MODEL_PATH", DEFAULT_MODEL_PATH)

# COCO class IDs: 67 = cell phone, 73 = book, 26 = handbag, 28 = suitcase
CLASS_CELL_PHONE = 67
COMPETING_CLASSES = {26, 28, 73}  # handbag, suitcase, book (chống nhận nhầm ví/sổ tay)

PHONE_MIN_CONF = 0.42
PHONE_HIGH_CONF = 0.62

model: Optional[YOLO] = None


def get_model() -> YOLO:
    global model
    if model is None:
        target_path = MODEL_PATH if os.path.exists(MODEL_PATH) else "yolo26n.pt"
        model = YOLO(target_path)
    return model


@asynccontextmanager
async def lifespan(_app: FastAPI):
    m = get_model()
    # Warm-up 1 ảnh nhỏ để lần gọi đầu tiên từ trình duyệt phản hồi tức thì
    dummy = Image.new("RGB", (320, 240), (0, 0, 0))
    m.predict(dummy, imgsz=320, conf=0.5, classes=[CLASS_CELL_PHONE], verbose=False)
    print(f"[ExamGuard YOLO26] Đã nạp mô hình thành công: {MODEL_PATH if os.path.exists(MODEL_PATH) else 'yolo26n.pt'}")
    yield


app = FastAPI(title="ExamGuard YOLO26 Phone Detection Service", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class DetectPhoneRequest(BaseModel):
    image: str
    origWidth: Optional[int] = None
    origHeight: Optional[int] = None


def compute_iou(box_a: List[float], box_b: List[float]) -> float:
    ax1, ay1, aw, ah = box_a
    bx1, by1, bw, bh = box_b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    union = aw * ah + bw * bh - inter
    return inter / max(1.0, union)


def decode_base64_image(image_str: str) -> Image.Image:
    payload = image_str.split("base64,", 1)[1] if "base64," in image_str else image_str
    raw_bytes = base64.b64decode(payload)
    return Image.open(io.BytesIO(raw_bytes)).convert("RGB")


@app.get("/health")
def health_check():
    loaded = model is not None
    return {
        "ok": True,
        "engine": "YOLO26",
        "model": os.path.basename(MODEL_PATH),
        "ready": loaded,
    }


@app.post("/detect-phone")
def detect_phone(req: DetectPhoneRequest):
    t0 = time.perf_counter()
    if not req.image:
        raise HTTPException(status_code=400, detail="Thiếu dữ liệu ảnh base64.")

    try:
        img = decode_base64_image(req.image)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Ảnh base64 không hợp lệ: {exc}")

    img_w, img_h = img.size
    target_w = float(req.origWidth or img_w)
    target_h = float(req.origHeight or img_h)
    scale_x = target_w / max(1.0, float(img_w))
    scale_y = target_h / max(1.0, float(img_h))

    yolo = get_model()
    results = yolo.predict(
        img,
        imgsz=416,
        conf=0.30,
        classes=[CLASS_CELL_PHONE, 26, 28, 73],
        verbose=False,
    )

    competing_boxes = []
    phone_candidates = []
    suspicious_objects = []

    if results and len(results) > 0 and results[0].boxes is not None:
        boxes = results[0].boxes
        for i in range(len(boxes)):
            cls_id = int(boxes.cls[i].item())
            conf = float(boxes.conf[i].item())
            x1, y1, x2, y2 = boxes.xyxy[i].tolist()
            bw = max(1.0, x2 - x1)
            bh = max(1.0, y2 - y1)
            bbox_img = [x1, y1, bw, bh]

            if cls_id in COMPETING_CLASSES:
                competing_boxes.append({"bbox": bbox_img, "conf": conf})
                if cls_id == 73 and conf >= 0.48:
                    suspicious_objects.append(
                        {
                            "class": "book",
                            "label": "Sách / Tài liệu",
                            "score": round(conf, 4),
                            "confidence": int(round(conf * 100)),
                            "bbox": [
                                round(x1 * scale_x, 1),
                                round(y1 * scale_y, 1),
                                round(bw * scale_x, 1),
                                round(bh * scale_y, 1),
                            ],
                        }
                    )
            elif cls_id == CLASS_CELL_PHONE and conf >= PHONE_MIN_CONF:
                phone_candidates.append({"bbox": bbox_img, "conf": conf})

    img_area = max(1.0, float(img_w * img_h))
    phones = []

    for cand in phone_candidates:
        bx, by, bw, bh = cand["bbox"]
        conf = cand["conf"]
        area_ratio = (bw * bh) / img_area
        aspect = max(bw, bh) / max(1.0, min(bw, bh))

        # Lọc nhiễu quá nhỏ hoặc quá lớn
        if area_ratio < 0.008 or area_ratio > 0.45:
            continue
        # Ví gập vuông khi độ tin cậy chưa cao
        if aspect < 1.18 and conf < 0.65:
            continue

        # Loại trừ nếu trùng vị trí với handbag / book / suitcase có độ tin cậy cao hơn hoặc tương đương
        overlapped = any(
            compute_iou(cand["bbox"], comp["bbox"]) > 0.45 and comp["conf"] >= conf - 0.08
            for comp in competing_boxes
        )
        if overlapped and conf < PHONE_HIGH_CONF:
            continue

        # Quy đổi tọa độ box về đúng kích thước video gốc trên trình duyệt
        scaled_bbox = [
            round(bx * scale_x, 1),
            round(by * scale_y, 1),
            round(bw * scale_x, 1),
            round(bh * scale_y, 1),
        ]
        confidence_pct = int(round(conf * 100))
        phones.append(
            {
                "class": "cell phone",
                "label": "Điện thoại",
                "score": round(conf, 4),
                "confidence": confidence_pct,
                "bbox": scaled_bbox,
            }
        )

    phones.sort(key=lambda item: item["score"], reverse=True)
    max_conf = phones[0]["confidence"] if phones else 0
    elapsed_ms = int(round((time.perf_counter() - t0) * 1000))

    return {
        "ok": True,
        "engine": "YOLO26",
        "phoneDetected": len(phones) > 0,
        "phones": phones,
        "objects": suspicious_objects,
        "maxConfidence": max_conf,
        "inferenceMs": elapsed_ms,
        "message": (
            f"CẢNH BÁO (YOLO26): Phát hiện ĐIỆN THOẠI trong khung hình ({max_conf}%)! Vui lòng cất ngay thiết bị khỏi khu vực thi."
            if len(phones) > 0
            else ""
        ),
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("AI_PORT", "8000"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
