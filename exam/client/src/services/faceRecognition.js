const MODEL_URL = '/models';

// Ngưỡng Euclidean chuẩn cho ResNet 128-D với 68-point full landmarks:
// Cùng 1 người (ảnh thẻ vs webcam) thường nằm trong 0.25 - 0.48; người khác thường > 0.60
export const FACE_MATCH_THRESHOLD = 0.52;
export const FACE_STRONG_MISMATCH_THRESHOLD = 0.60;

// Ngưỡng phát hiện quay mặt sang một bên từ 68 điểm mốc khuôn mặt (landmarks)
export const HEAD_YAW_THRESHOLD = 0.34;
export const HEAD_EYE_YAW_THRESHOLD = 0.42;

let faceapiMod = null;
let modelsLoaded = false;
let modelsLoadingPromise = null;

/**
 * Tải động (lazy-load) thư viện @vladmandic/face-api và 3 mô hình AI 128-D
 * Chỉ tải khi thực sự mở camera — không làm lag lúc mới vào trang web
 */
export async function loadFaceModels() {
  if (modelsLoaded && faceapiMod) return true;
  if (modelsLoadingPromise) return modelsLoadingPromise;

  modelsLoadingPromise = (async () => {
    if (!faceapiMod) {
      faceapiMod = await import('@vladmandic/face-api');
    }
    await Promise.all([
      faceapiMod.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapiMod.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapiMod.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
    ]);
    modelsLoaded = true;
    return true;
  })().catch((err) => {
    modelsLoadingPromise = null;
    throw err;
  });

  return modelsLoadingPromise;
}

/**
 * Tính khoảng cách Euclidean giữa 2 vector 128 chiều
 */
export function euclideanDistance128(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== 128 || vecB.length !== 128) {
    return 1.0;
  }
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const d = vecA[i] - vecB[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Đổi khoảng cách Euclidean 128-D sang % tương đồng trực quan (đường cong logistic hiệu chuẩn cho dlib ResNet-34):
 * - dist ~ 0.32 -> ~88%, dist ~ 0.40 -> ~78%, dist ~ 0.48 -> ~63%, dist = 0.52 -> ~54%, dist >= 0.62 -> <= 33%
 */
export function distanceToSimilarity(distance) {
  if (typeof distance !== 'number' || Number.isNaN(distance)) return 0;
  if (distance <= 0.15) return 99;
  const score = 100 / (1 + Math.exp(9 * (distance - 0.54)));
  return Math.max(0, Math.min(99, Math.round(score)));
}

/**
 * Ước lượng góc quay ngang của đầu (Yaw) từ 68-point landmarks để phân biệt
 * hành vi quay nghiêng mặt với sai khuôn mặt (người khác).
 */
export function estimateHeadPose(landmarks) {
  const pts = landmarks?.positions;
  if (!Array.isArray(pts) || pts.length < 46) {
    return { isTurnedAway: false, yaw: 0, eyeYaw: 0, direction: 'center' };
  }

  const leftEdgeX = (pts[0].x + pts[1].x + pts[2].x) / 3;
  const rightEdgeX = (pts[14].x + pts[15].x + pts[16].x) / 3;
  const noseX = pts[30].x;
  const faceWidth = Math.abs(rightEdgeX - leftEdgeX);

  let jawYaw = 0;
  if (faceWidth > 1) {
    const distLeft = Math.abs(noseX - leftEdgeX);
    const distRight = Math.abs(rightEdgeX - noseX);
    jawYaw = (distLeft - distRight) / faceWidth;
  }

  const leftEyeX = (pts[36].x + pts[39].x) / 2;
  const rightEyeX = (pts[42].x + pts[45].x) / 2;
  const eyesMidX = (leftEyeX + rightEyeX) / 2;
  const interEyeDist = Math.abs(rightEyeX - leftEyeX);
  const eyeYaw = interEyeDist > 1 ? Math.abs(noseX - eyesMidX) / interEyeDist : 0;

  const isTurnedAway = Math.abs(jawYaw) >= HEAD_YAW_THRESHOLD || eyeYaw >= HEAD_EYE_YAW_THRESHOLD;
  const direction = !isTurnedAway ? 'center' : jawYaw > 0 ? 'right' : 'left';

  return {
    isTurnedAway,
    yaw: Number(jawYaw.toFixed(3)),
    eyeYaw: Number(eyeYaw.toFixed(3)),
    direction
  };
}

/**
 * Trích xuất vector 128-D với Full 68-point Landmarks (chính xác cao hơn nhiều so với tiny landmarks)
 */
export async function extractFaceDescriptor(mediaElement, options = {}) {
  await loadFaceModels();
  const inputSize = options.inputSize || 320;
  const scoreThreshold = options.scoreThreshold || 0.4;

  const faceapi = faceapiMod;
  const detections = await faceapi
    .detectAllFaces(
      mediaElement,
      new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold })
    )
    .withFaceLandmarks(false)
    .withFaceDescriptors();

  if (!detections || detections.length === 0) {
    return { faceCount: 0, descriptor: null, box: null };
  }

  if (detections.length >= 2) {
    return {
      faceCount: detections.length,
      descriptor: null,
      box: detections[0].detection.box
    };
  }

  return {
    faceCount: 1,
    descriptor: Array.from(detections[0].descriptor),
    box: detections[0].detection.box
  };
}

/**
 * Trích xuất cặp vector chuẩn (ảnh gốc + ảnh lật ngang) từ URL ảnh hồ sơ
 * Tự động thử đa tỷ lệ (320 -> 416) để luôn bắt được khuôn mặt rõ nhất từ ảnh hồ sơ
 */
export async function extractReferenceDescriptorsFromUrl(imageUrl) {
  if (!imageUrl) return [];
  await loadFaceModels();

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Không thể tải ảnh hồ sơ để trích xuất khuôn mặt.'));
    el.src = imageUrl;
  });

  const descriptors = [];

  // 1. Trích xuất từ ảnh gốc (thử 320, fallback 416 nếu ảnh xa/nhỏ)
  let orig = await extractFaceDescriptor(img, { inputSize: 320, scoreThreshold: 0.35 });
  if (orig.faceCount !== 1 || !orig.descriptor) {
    orig = await extractFaceDescriptor(img, { inputSize: 416, scoreThreshold: 0.28 });
  }
  if (orig.faceCount === 1 && orig.descriptor) {
    descriptors.push(orig.descriptor);
  }

  // 2. Trích xuất thêm bản lật ngang (tương thích cả ảnh selfie lật gương)
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 480;
    canvas.height = img.naturalHeight || img.height || 480;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let flipped = await extractFaceDescriptor(canvas, { inputSize: 320, scoreThreshold: 0.35 });
    if (flipped.faceCount !== 1 || !flipped.descriptor) {
      flipped = await extractFaceDescriptor(canvas, { inputSize: 416, scoreThreshold: 0.28 });
    }
    if (flipped.faceCount === 1 && flipped.descriptor) {
      descriptors.push(flipped.descriptor);
    }
  } catch {
    // Bỏ qua nếu canvas lỗi
  }

  return descriptors;
}

/**
 * Bộ làm mượt khoảng cách khuôn mặt theo cửa sổ trượt (giảm nhấp nháy do rung/mờ 1 khung hình
 * nhưng vẫn bắt tức thì người khác hoặc mất mặt)
 */
export function createFaceStabilityTracker() {
  let recentDistances = [];
  let consecutiveMismatch = 0;

  return {
    reset() {
      recentDistances = [];
      consecutiveMismatch = 0;
    },
    evaluate(rawResult) {
      if (
        !rawResult ||
        rawResult.status === 'no_face' ||
        rawResult.status === 'multiple_faces' ||
        rawResult.status === 'turned_away'
      ) {
        recentDistances = [];
        consecutiveMismatch = 0;
        return rawResult;
      }

      if (typeof rawResult.distance !== 'number') {
        return rawResult;
      }

      recentDistances.push(rawResult.distance);
      if (recentDistances.length > 3) {
        recentDistances.shift();
      }

      // Tính trung bình có trọng số (ưu tiên khung hình mới nhất để phản hồi nhanh)
      const weights = recentDistances.length === 3 ? [0.2, 0.3, 0.5] : recentDistances.length === 2 ? [0.35, 0.65] : [1];
      let smoothDist = 0;
      for (let i = 0; i < recentDistances.length; i++) {
        smoothDist += recentDistances[i] * weights[i];
      }

      const smoothSim = distanceToSimilarity(smoothDist);

      if (rawResult.distance > FACE_STRONG_MISMATCH_THRESHOLD || smoothDist > FACE_MATCH_THRESHOLD) {
        consecutiveMismatch += 1;
      } else {
        consecutiveMismatch = 0;
      }

      // Nếu lệch rất rõ (> 0.55) thì cảnh báo ngay lập tức; nếu sát ngưỡng thì xác nhận sau 2 khung hình
      const isMismatch =
        rawResult.distance > FACE_STRONG_MISMATCH_THRESHOLD ||
        (smoothDist > FACE_MATCH_THRESHOLD && consecutiveMismatch >= 2);

      if (isMismatch) {
        return {
          ...rawResult,
          status: 'mismatch',
          distance: Number(smoothDist.toFixed(3)),
          similarity: smoothSim,
          message: `Cảnh báo: KHÔNG ĐÚNG KHUÔN MẶT đã đăng ký trong hồ sơ! (Khớp: ${smoothSim}%)`
        };
      }

      return {
        ...rawResult,
        status: 'match',
        distance: Number(smoothDist.toFixed(3)),
        similarity: smoothSim,
        message: `Đúng khuôn mặt thí sinh đã đăng ký (Độ tương đồng: ${smoothSim}%).`
      };
    }
  };
}

/**
 * Bắt nhanh chỉ tọa độ khung khuôn mặt (~10-14ms) để bám theo chuyển động đầu mượt mà
 * mà không phải chạy lại toàn bộ mạng ResNet 128-D ở khung hình trung gian
 */
export async function trackFaceBoxesFast(videoElement) {
  if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
    return { faceCount: 0, boxes: [] };
  }
  await loadFaceModels();
  const faceapi = faceapiMod;
  const raw = await faceapi.detectAllFaces(
    videoElement,
    new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.42 })
  );
  if (!raw || raw.length === 0) {
    return { faceCount: 0, boxes: [] };
  }
  return {
    faceCount: raw.length,
    boxes: raw.map((d) => ({
      x: d.box.x,
      y: d.box.y,
      width: d.box.width,
      height: d.box.height
    }))
  };
}

/**
 * Kiểm tra nhanh 1 khung hình webcam thời gian thực (~35-60ms):
 * - 0 khuôn mặt -> báo NO_FACE tức thì (~12ms)
 * - >= 2 khuôn mặt -> báo MULTIPLE_FACES tức thì (~15ms)
 * - 1 khuôn mặt -> đối chiếu 128-D với Full 68 Landmarks + trả về tọa độ khung mặt để vẽ overlay
 */
export async function verifyVideoFrameRealtime(videoElement, referenceDescriptors = []) {
  if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
    return { status: 'checking', faceCount: 0, boxes: [], message: 'Đang khởi tạo khung hình Camera...' };
  }

  await loadFaceModels();
  const faceapi = faceapiMod;

  const detectorOpts = new faceapi.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.42
  });

  const validRefs = Array.isArray(referenceDescriptors)
    ? referenceDescriptors.filter((d) => Array.isArray(d) && d.length === 128)
    : [];

  // Chạy 1 lượt duy nhất (Full 68 Landmarks cho độ căn chỉnh khuôn mặt tối ưu)
  const detections = validRefs.length > 0
    ? await faceapi
        .detectAllFaces(videoElement, detectorOpts)
        .withFaceLandmarks(false)
        .withFaceDescriptors()
    : await faceapi.detectAllFaces(videoElement, detectorOpts);

  if (!detections || detections.length === 0) {
    return {
      status: 'no_face',
      faceCount: 0,
      distance: null,
      similarity: 0,
      boxes: [],
      message: 'Không phát hiện khuôn mặt trong khung hình! Vui lòng ngồi chính diện trước camera.'
    };
  }

  const boxes = detections.map((d) => {
    const b = d.detection ? d.detection.box : d.box;
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  });

  if (detections.length >= 2) {
    return {
      status: 'multiple_faces',
      faceCount: detections.length,
      distance: null,
      similarity: 0,
      boxes,
      message: `Cảnh báo: Phát hiện ${detections.length} người trong khung hình! Quy chế chỉ cho phép 1 thí sinh duy nhất.`
    };
  }

  if (validRefs.length === 0) {
    return {
      status: 'match',
      faceCount: 1,
      distance: null,
      similarity: null,
      boxes,
      message: 'Phát hiện 1 khuôn mặt rõ nét (chưa có dữ liệu khuôn mặt mẫu để đối chiếu).'
    };
  }

  const fullDetection = detections[0];
  if (!fullDetection || !fullDetection.descriptor) {
    return {
      status: 'no_face',
      faceCount: 0,
      distance: null,
      similarity: 0,
      boxes: [],
      message: 'Khuôn mặt chưa rõ nét hoặc bị khuất. Vui lòng nhìn thẳng vào camera.'
    };
  }

  const liveVec = Array.from(fullDetection.descriptor);
  let minDistance = Infinity;
  for (const refVec of validRefs) {
    const dist = euclideanDistance128(liveVec, refVec);
    if (dist < minDistance) minDistance = dist;
  }

  const similarity = distanceToSimilarity(minDistance);
  const pose = estimateHeadPose(fullDetection.landmarks);

  // Khi thí sinh quay nghiêng mặt quá mức, báo nhắc nhìn thẳng thay vì kết luận nhầm là "Sai khuôn mặt"
  if (pose.isTurnedAway) {
    return {
      status: 'turned_away',
      faceCount: 1,
      distance: Number(minDistance.toFixed(3)),
      similarity,
      pose,
      boxes,
      descriptor: liveVec,
      message: 'Vui lòng nhìn thẳng vào camera! Khuôn mặt đang quay nghiêng nên không thể xác thực chính xác.'
    };
  }

  const isMatch = minDistance <= FACE_MATCH_THRESHOLD;

  if (!isMatch) {
    return {
      status: 'mismatch',
      faceCount: 1,
      distance: Number(minDistance.toFixed(3)),
      similarity,
      boxes,
      descriptor: liveVec,
      message: `Cảnh báo: KHÔNG ĐÚNG KHUÔN MẶT đã đăng ký trong hồ sơ! (Khớp: ${similarity}%)`
    };
  }

  return {
    status: 'match',
    faceCount: 1,
    distance: Number(minDistance.toFixed(3)),
    similarity,
    boxes,
    descriptor: liveVec,
    message: `Đúng khuôn mặt thí sinh đã đăng ký (Độ tương đồng: ${similarity}%).`
  };
}
