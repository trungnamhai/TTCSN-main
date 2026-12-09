let cocoModel = null;
let cocoLoadingPromise = null;

// Trạng thái YOLO26 Python backend (ưu tiên số 1)
let yoloOfflineUntil = 0;
let yoloBinarySupported = true;
let yoloCaptureCanvas = null;
let cocoScratchCanvas = null;

// Ngưỡng tối ưu cho lớp 'cell phone' khi dự phòng bằng COCO-SSD trình duyệt
const PHONE_MIN_SCORE = 0.45;
const PHONE_HIGH_CONF_SCORE = 0.62;
const COMPETING_NON_PHONE_CLASSES = new Set(['handbag', 'book', 'suitcase', 'backpack', 'wallet', 'purse']);

export function isYoloLikelyOnline() {
  return Date.now() >= yoloOfflineUntil;
}

/**
 * Kiểm tra nhanh xem dịch vụ YOLOv8 Python có đang hoạt động không
 */
export async function checkYoloHealth() {
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 1200);
    const res = await fetch('/api/ai/health', { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return false;
    const data = await res.json();
    if (data?.ok) {
      yoloOfflineUntil = 0;
      return true;
    }
    return false;
  } catch {
    yoloOfflineUntil = Date.now() + 20000;
    return false;
  }
}

/**
 * Tải động (lazy-load) TensorFlow.js & mô hình COCO-SSD (mobilenet_v2) dùng làm dự phòng
 * Nếu YOLOv8 Python đang bật thì không cần tải nặng COCO-SSD lên trình duyệt
 */
export async function loadObjectDetectionModel() {
  const yoloUp = await checkYoloHealth();
  if (yoloUp) {
    return { engine: 'YOLO26' };
  }
  return loadCocoSsdFallbackModel();
}

async function loadCocoSsdFallbackModel() {
  if (cocoModel) return cocoModel;
  if (cocoLoadingPromise) return cocoLoadingPromise;

  cocoLoadingPromise = (async () => {
    const [tf, cocoSsd] = await Promise.all([
      import('@tensorflow/tfjs'),
      import('@tensorflow-models/coco-ssd')
    ]);
    try {
      await tf.ready();
      if (tf.getBackend() !== 'webgl') {
        await tf.setBackend('webgl').catch(() => {});
      }
    } catch {
      // Dùng backend mặc định nếu WebGL không khả dụng
    }

    cocoModel = await cocoSsd.load({ base: 'mobilenet_v2' });
    return cocoModel;
  })().catch((err) => {
    cocoLoadingPromise = null;
    throw err;
  });

  return cocoLoadingPromise;
}

/**
 * Nén khung hình bất đồng bộ sang JPEG Blob (~384px, 0.64) không chặn luồng UI chính
 * để gửi thẳng nhị phân tới YOLO26 Python (/api/ai/detect-phone-bin).
 */
function captureCompactJpegBlob(mediaElement, origW, origH) {
  // YOLO26 letterbox về 384px nên chỉ cần gửi ~480px: nén JPEG nhanh hơn, upload nhẹ hơn ~45%
  const maxDim = 480;
  const scale = Math.min(1, maxDim / Math.max(origW, origH, 1));
  const tw = Math.max(1, Math.round(origW * scale));
  const th = Math.max(1, Math.round(origH * scale));

  if (!yoloCaptureCanvas) {
    yoloCaptureCanvas = document.createElement('canvas');
  }
  if (yoloCaptureCanvas.width !== tw || yoloCaptureCanvas.height !== th) {
    yoloCaptureCanvas.width = tw;
    yoloCaptureCanvas.height = th;
  }
  const ctx = yoloCaptureCanvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mediaElement, 0, 0, tw, th);

  if (typeof yoloCaptureCanvas.toBlob === 'function') {
    return new Promise((resolve) => {
      yoloCaptureCanvas.toBlob((blob) => resolve(blob || null), 'image/jpeg', 0.82);
    });
  }
  return Promise.resolve(null);
}

/**
 * Dự phòng base64 JSON nếu trình duyệt không hỗ trợ toBlob hoặc backend cũ chưa bật /detect-phone-bin
 */
function captureCompactJpeg(mediaElement, origW, origH) {
  const maxDim = 384;
  const scale = Math.min(1, maxDim / Math.max(origW, origH, 1));
  const tw = Math.max(1, Math.round(origW * scale));
  const th = Math.max(1, Math.round(origH * scale));

  if (!yoloCaptureCanvas) {
    yoloCaptureCanvas = document.createElement('canvas');
  }
  if (yoloCaptureCanvas.width !== tw || yoloCaptureCanvas.height !== th) {
    yoloCaptureCanvas.width = tw;
    yoloCaptureCanvas.height = th;
  }
  const ctx = yoloCaptureCanvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(mediaElement, 0, 0, tw, th);
  return yoloCaptureCanvas.toDataURL('image/jpeg', 0.62);
}

/**
 * Gọi YOLO26 Python — ưu tiên truyền nhị phân /api/ai/detect-phone-bin, tự fallback sang JSON nếu cần
 */
async function detectPhoneViaYolo(mediaElement, origW, origH) {
  if (Date.now() < yoloOfflineUntil) return null;

  try {
    let res = null;
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 1450);

    if (yoloBinarySupported) {
      const blob = await captureCompactJpegBlob(mediaElement, origW, origH);
      if (blob) {
        res = await fetch(`/api/ai/detect-phone-bin?w=${Math.round(origW)}&h=${Math.round(origH)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg' },
          body: blob,
          signal: controller.signal
        });
        if (res.status === 404) {
          // Backend cũ chưa có endpoint binary -> chuyển sang JSON cho các lần sau
          yoloBinarySupported = false;
          res = null;
        }
      }
    }

    if (!res) {
      const image = captureCompactJpeg(mediaElement, origW, origH);
      if (!image) {
        clearTimeout(tid);
        return null;
      }
      res = await fetch('/api/ai/detect-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, origWidth: origW, origHeight: origH }),
        signal: controller.signal
      });
    }

    clearTimeout(tid);

    if (!res.ok) {
      yoloOfflineUntil = Date.now() + 20000;
      return null;
    }

    const data = await res.json();
    if (!data?.ok) {
      yoloOfflineUntil = Date.now() + 20000;
      return null;
    }

    return {
      engine: data.engine || 'YOLO26',
      phoneDetected: Boolean(data.phoneDetected),
      phones: Array.isArray(data.phones) ? data.phones : [],
      objects: Array.isArray(data.objects) ? data.objects : [],
      maxConfidence: Number(data.maxConfidence || 0),
      inferenceMs: data.inferenceMs || null,
      message: data.message || ''
    };
  } catch {
    yoloOfflineUntil = Date.now() + 20000;
    return null;
  }
}

function computeIoU(boxA, boxB) {
  const x1 = Math.max(boxA[0], boxB[0]);
  const y1 = Math.max(boxA[1], boxB[1]);
  const x2 = Math.min(boxA[0] + boxA[2], boxB[0] + boxB[2]);
  const y2 = Math.min(boxA[1] + boxA[3], boxB[1] + boxB[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const areaA = boxA[2] * boxA[3];
  const areaB = boxB[2] * boxB[3];
  return inter / Math.max(1, areaA + areaB - inter);
}

let inspectCanvas = null;
function hasPhoneVisualCues(mediaElement, bbox) {
  try {
    const [bx, by, bw, bh] = bbox;
    if (bw < 16 || bh < 16) return false;
    if (!inspectCanvas) {
      inspectCanvas = document.createElement('canvas');
      inspectCanvas.width = 40;
      inspectCanvas.height = 40;
    }
    const ctx = inspectCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(mediaElement, bx, by, bw, bh, 0, 0, 40, 40);
    const { data } = ctx.getImageData(0, 0, 40, 40);
    const n = 40 * 40;
    let sum = 0;
    let sumSq = 0;
    let brightPixels = 0;
    let darkPixels = 0;

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const luma = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      sum += luma;
      sumSq += luma * luma;
      if (luma > 185) brightPixels++;
      if (luma < 55) darkPixels++;
    }

    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    const brightRatio = brightPixels / n;
    const darkRatio = darkPixels / n;

    if (std < 28 && brightRatio < 0.04) return false;
    if (darkRatio > 0.72 && std < 32 && brightRatio < 0.02) return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Phát hiện điện thoại chế độ LAI (Hybrid):
 * - Ưu tiên 1: YOLOv8 Python (exam/yolov8n.pt qua FastAPI) — chính xác cao nhất
 * - Dự phòng tự động: COCO-SSD MobileNetV2 trên trình duyệt (kèm bộ lọc chống nhận nhầm ví)
 */
export async function detectPhonesInFrame(mediaElement) {
  if (!mediaElement) {
    return { engine: 'NONE', phoneDetected: false, phones: [], maxConfidence: 0, message: '' };
  }

  let frameW = 640;
  let frameH = 480;
  if (typeof HTMLVideoElement !== 'undefined' && mediaElement instanceof HTMLVideoElement) {
    if (mediaElement.readyState < 2 || mediaElement.videoWidth === 0) {
      return { engine: 'NONE', phoneDetected: false, phones: [], maxConfidence: 0, message: '' };
    }
    frameW = mediaElement.videoWidth;
    frameH = mediaElement.videoHeight;
  } else if (typeof HTMLImageElement !== 'undefined' && mediaElement instanceof HTMLImageElement) {
    frameW = mediaElement.naturalWidth || mediaElement.width || 640;
    frameH = mediaElement.naturalHeight || mediaElement.height || 480;
  }

  // 1. Ưu tiên gọi YOLOv8 Python nếu đang bật
  const yoloResult = await detectPhoneViaYolo(mediaElement, frameW, frameH);
  if (yoloResult) {
    return yoloResult;
  }

  // 2. Tự động dự phòng sang COCO-SSD trình duyệt khi YOLO26 offline (thu nhỏ 320px để GPU nhẹ & mượt)
  const model = await loadCocoSsdFallbackModel();
  const cocoMaxDim = 320;
  const cocoScale = Math.min(1, cocoMaxDim / Math.max(frameW, frameH, 1));
  const cw = Math.max(1, Math.round(frameW * cocoScale));
  const ch = Math.max(1, Math.round(frameH * cocoScale));
  let detectInput = mediaElement;
  let invX = 1;
  let invY = 1;

  if (typeof document !== 'undefined' && cocoScale < 1) {
    if (!cocoScratchCanvas) cocoScratchCanvas = document.createElement('canvas');
    if (cocoScratchCanvas.width !== cw || cocoScratchCanvas.height !== ch) {
      cocoScratchCanvas.width = cw;
      cocoScratchCanvas.height = ch;
    }
    const cctx = cocoScratchCanvas.getContext('2d');
    if (cctx) {
      cctx.drawImage(mediaElement, 0, 0, cw, ch);
      detectInput = cocoScratchCanvas;
      invX = frameW / cw;
      invY = frameH / ch;
    }
  }

  const rawPredictions = await model.detect(detectInput, 10, 0.34);
  const predictions = rawPredictions.map((p) => ({
    ...p,
    bbox: [
      p.bbox[0] * invX,
      p.bbox[1] * invY,
      p.bbox[2] * invX,
      p.bbox[3] * invY
    ]
  }));

  const competingBoxes = predictions.filter((p) =>
    COMPETING_NON_PHONE_CLASSES.has(String(p.class || '').toLowerCase())
  );

  const frameArea = Math.max(1, frameW * frameH);
  const phones = [];
  const objects = [];
  const PROHIBITED_OBJECT_LABELS = {
    book: 'Sách / Tài liệu',
    laptop: 'Thiết bị khác',
    remote: 'Thiết bị lạ'
  };

  for (const pred of predictions) {
    const cls = String(pred.class || '').toLowerCase();
    const score = Number(pred.score || 0);

    // Ghi nhận thêm vật thể nghi vấn (sách/tài liệu, laptop phụ) để hiển thị khung khoanh cho giảng viên
    if (PROHIBITED_OBJECT_LABELS[cls] && score >= 0.52) {
      const [ox, oy, ow, oh] = pred.bbox;
      const oAreaRatio = (ow * oh) / frameArea;
      if (oAreaRatio >= 0.015 && oAreaRatio <= 0.65) {
        objects.push({
          class: cls,
          label: PROHIBITED_OBJECT_LABELS[cls],
          score,
          confidence: Math.round(score * 100),
          bbox: pred.bbox
        });
      }
      continue;
    }

    if (cls !== 'cell phone' || score < PHONE_MIN_SCORE) continue;

    const [bx, by, bw, bh] = pred.bbox;
    const areaRatio = (bw * bh) / frameArea;
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));

    if (areaRatio < 0.008 || areaRatio > 0.52) continue;
    if (aspect < 1.12 && score < 0.62) continue;
    if (aspect > 3.5) continue;

    const overlappedCompeting = competingBoxes.some(
      (comp) => computeIoU(pred.bbox, comp.bbox) > 0.46 && comp.score >= score - 0.10
    );
    if (overlappedCompeting) continue;

    if (score < PHONE_HIGH_CONF_SCORE && !hasPhoneVisualCues(mediaElement, pred.bbox)) {
      continue;
    }

    phones.push({
      class: 'cell phone',
      label: 'Điện thoại',
      score,
      confidence: Math.round(score * 100),
      bbox: pred.bbox
    });
  }

  phones.sort((a, b) => b.score - a.score);
  const maxConfidence = phones.length > 0 ? phones[0].confidence : 0;

  return {
    engine: 'COCO-SSD',
    phoneDetected: phones.length > 0,
    phones,
    objects,
    maxConfidence,
    message:
      phones.length > 0
        ? `CẢNH BÁO (COCO-SSD): Phát hiện ĐIỆN THOẠI trong khung hình (${maxConfidence}%)! Vui lòng cất ngay thiết bị khỏi khu vực thi.`
        : ''
  };
}

/**
 * Bộ ổn định phát hiện điện thoại chống báo giả & chống rung khung:
 * - Với YOLO26: bắt tức thì nếu >= 54%, hoặc 2 khung hình liên tiếp nếu 34% - 53%
 * - Với COCO-SSD dự phòng: bắt tức thì nếu >= 62%, hoặc 2 khung hình liên tiếp nếu 45% - 61%
 * - Dung sai 1 khung hình lỡ nhịp (khi điện thoại di chuyển nhanh gần mặt) + làm mượt EMA tọa độ bbox
 */
export function createPhoneStabilityTracker() {
  let consecutiveHits = 0;
  let consecutiveMisses = 0;
  let lastConfirmedAt = 0;
  let lastConfirmedResult = null;
  let smoothedPhones = [];
  const HOLD_MS = 1100;

  const smoothPhoneList = (rawPhones = []) => {
    if (!Array.isArray(rawPhones) || rawPhones.length === 0) {
      smoothedPhones = [];
      return [];
    }
    // Lớp phủ đã nội suy 60fps nên EMA ở đây chỉ lọc rung nhẹ, ưu tiên bám sát vị trí mới (ít trễ)
    const alpha = 0.78;
    const next = rawPhones.map((p) => {
      const match = smoothedPhones.find((sp) => computeIoU(sp.bbox, p.bbox) > 0.2);
      if (!match) return { ...p, bbox: [...p.bbox] };
      return {
        ...p,
        bbox: [
          match.bbox[0] + (p.bbox[0] - match.bbox[0]) * alpha,
          match.bbox[1] + (p.bbox[1] - match.bbox[1]) * alpha,
          match.bbox[2] + (p.bbox[2] - match.bbox[2]) * alpha,
          match.bbox[3] + (p.bbox[3] - match.bbox[3]) * alpha
        ]
      };
    });
    smoothedPhones = next;
    return next;
  };

  return {
    reset() {
      consecutiveHits = 0;
      consecutiveMisses = 0;
      lastConfirmedAt = 0;
      lastConfirmedResult = null;
      smoothedPhones = [];
    },
    evaluate(rawResult) {
      const now = Date.now();
      const isYolo = String(rawResult?.engine || '').startsWith('YOLO');
      const highThreshold = isYolo ? 54 : 62;
      const minConsecutive = 2;

      if (rawResult?.phoneDetected) {
        consecutiveHits += 1;
        consecutiveMisses = 0;
        if (rawResult.maxConfidence >= highThreshold || consecutiveHits >= minConsecutive) {
          const phones = smoothPhoneList(rawResult.phones);
          const confirmedRes = { ...rawResult, phones, confirmed: true };
          lastConfirmedAt = now;
          lastConfirmedResult = confirmedRes;
          return confirmedRes;
        }
        return {
          ...rawResult,
          phoneDetected: false,
          phones: [],
          objects: rawResult?.objects || [],
          confirmed: false,
          message: ''
        };
      }

      consecutiveMisses += 1;
      if (consecutiveMisses >= 2) {
        consecutiveHits = 0;
      }

      if (lastConfirmedResult && now - lastConfirmedAt < HOLD_MS) {
        return {
          ...lastConfirmedResult,
          objects: rawResult?.objects || lastConfirmedResult.objects || [],
          confirmed: true,
          holding: true
        };
      }

      lastConfirmedResult = null;
      smoothedPhones = [];
      return {
        engine: rawResult?.engine || 'NONE',
        phoneDetected: false,
        phones: [],
        objects: rawResult?.objects || [],
        maxConfidence: 0,
        confirmed: false,
        message: ''
      };
    }
  };
}
