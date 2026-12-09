import { apiRequest } from './api';

const MODEL_URL = '/models';
const profileDescriptorCache = new Map();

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
// Mỗi luồng AI dùng canvas thu nhỏ riêng để không ghi đè ảnh của nhau khi chạy xen kẽ
const faceScratchCanvases = new Map();

export function isFaceModelsLoaded() {
  return Boolean(modelsLoaded && faceapiMod);
}

/**
 * Tải động (lazy-load) thư viện @vladmandic/face-api và 3 mô hình AI 128-D
 * Kèm 1 lượt warm-up nhẹ trên canvas 128x128 để biên dịch sẵn WebGL shader,
 * giúp thao tác bấm chụp ảnh xác thực phản hồi tức thì không bị khựng.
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

    // Warm-up WebGL shader trên ảnh rỗng siêu nhỏ (~10ms) để lần chụp đầu tiên không bị khựng
    try {
      if (typeof document !== 'undefined') {
        const dummy = document.createElement('canvas');
        dummy.width = 128;
        dummy.height = 128;
        await faceapiMod.detectSingleFace(
          dummy,
          new faceapiMod.TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.5 })
        );
      }
    } catch {
      // Bỏ qua nếu môi trường không hỗ trợ warm-up
    }

    modelsLoaded = true;
    return true;
  })().catch((err) => {
    modelsLoadingPromise = null;
    throw err;
  });

  return modelsLoadingPromise;
}

/**
 * Thu nhỏ nguồn ảnh/video quá lớn (> maxDim) vào canvas tái sử dụng để tăng tốc
 * tải texture lên GPU WebGL khi trích xuất khuôn mặt.
 */
function prepareMediaForFaceApi(mediaElement, maxDim = 480, scratchKey = 'default') {
  let origW = 0;
  let origH = 0;
  if (typeof HTMLVideoElement !== 'undefined' && mediaElement instanceof HTMLVideoElement) {
    origW = mediaElement.videoWidth || 0;
    origH = mediaElement.videoHeight || 0;
  } else if (typeof HTMLImageElement !== 'undefined' && mediaElement instanceof HTMLImageElement) {
    origW = mediaElement.naturalWidth || mediaElement.width || 0;
    origH = mediaElement.naturalHeight || mediaElement.height || 0;
  } else if (typeof HTMLCanvasElement !== 'undefined' && mediaElement instanceof HTMLCanvasElement) {
    origW = mediaElement.width || 0;
    origH = mediaElement.height || 0;
  }

  if (!origW || !origH || Math.max(origW, origH) <= maxDim || typeof document === 'undefined') {
    return { input: mediaElement, scaleX: 1, scaleY: 1, origW, origH };
  }

  const ratio = maxDim / Math.max(origW, origH);
  const tw = Math.max(1, Math.round(origW * ratio));
  const th = Math.max(1, Math.round(origH * ratio));

  let scratch = faceScratchCanvases.get(scratchKey);
  if (!scratch) {
    scratch = document.createElement('canvas');
    faceScratchCanvases.set(scratchKey, scratch);
  }
  if (scratch.width !== tw || scratch.height !== th) {
    scratch.width = tw;
    scratch.height = th;
  }
  const ctx = scratch.getContext('2d');
  if (!ctx) {
    return { input: mediaElement, scaleX: 1, scaleY: 1, origW, origH };
  }
  ctx.drawImage(mediaElement, 0, 0, tw, th);
  return {
    input: scratch,
    scaleX: origW / tw,
    scaleY: origH / th,
    origW,
    origH
  };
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
  const inputSize = options.inputSize || 224;
  const scoreThreshold = options.scoreThreshold || 0.4;
  const maxDim = options.maxDim || 480;

  const faceapi = faceapiMod;
  const { input, scaleX, scaleY } = prepareMediaForFaceApi(mediaElement, maxDim);

  // Bước 1: Chỉ chạy TinyFaceDetector siêu nhẹ (~10-15ms) để kiểm tra số lượng mặt trước
  // Nếu 0 mặt hoặc >= 2 mặt thì trả về ngay mà KHÔNG cần chạy 68-landmarks + ResNet 128-D nặng!
  const rawDetections = await faceapi.detectAllFaces(
    input,
    new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold })
  );

  if (!rawDetections || rawDetections.length === 0) {
    return { faceCount: 0, descriptor: null, box: null, boxes: [] };
  }

  const scaledBoxes = rawDetections.map((d) => ({
    x: d.box.x * scaleX,
    y: d.box.y * scaleY,
    width: d.box.width * scaleX,
    height: d.box.height * scaleY
  }));

  if (rawDetections.length >= 2) {
    return {
      faceCount: rawDetections.length,
      descriptor: null,
      box: scaledBoxes[0],
      boxes: scaledBoxes
    };
  }

  // Bước 2: Đúng 1 khuôn mặt -> mới chạy landmarks + 128-D descriptor cho 1 mặt duy nhất
  const singleFull = await faceapi
    .detectSingleFace(
      input,
      new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold })
    )
    .withFaceLandmarks(false)
    .withFaceDescriptor();

  if (!singleFull || !singleFull.descriptor) {
    return { faceCount: 0, descriptor: null, box: null, boxes: [] };
  }

  const b = singleFull.detection.box;
  const scaledBox = {
    x: b.x * scaleX,
    y: b.y * scaleY,
    width: b.width * scaleX,
    height: b.height * scaleY
  };

  return {
    faceCount: 1,
    descriptor: Array.from(singleFull.descriptor),
    box: scaledBox,
    boxes: [scaledBox],
    landmarks: singleFull.landmarks
  };
}

/**
 * Trích xuất cặp vector chuẩn (ảnh gốc + ảnh lật ngang) từ URL ảnh hồ sơ
 * Tự động thử đa tỷ lệ (320 -> 416) để luôn bắt được khuôn mặt rõ nhất từ ảnh hồ sơ
 */
export async function extractReferenceDescriptorsFromUrl(imageUrl) {
  if (!imageUrl) return [];
  if (profileDescriptorCache.has(imageUrl)) {
    return profileDescriptorCache.get(imageUrl);
  }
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

  if (descriptors.length > 0) {
    profileDescriptorCache.set(imageUrl, descriptors);
  }
  return descriptors;
}

/**
 * Tải danh sách vector khuôn mặt chuẩn 128-D đã đăng ký của thí sinh từ DB (/auth/me)
 * và trích xuất bổ sung từ ảnh hồ sơ (ảnh gốc + ảnh lật ngang) để đối chiếu chính xác
 * cả khi Check-in vào phòng thi và trong suốt quá trình giám sát làm bài.
 */
export async function loadStudentProfileDescriptors({ token, user } = {}) {
  let resolvedUser = user || null;
  if (token) {
    try {
      const meData = await apiRequest('/auth/me', { token });
      if (meData?.user) {
        resolvedUser = meData.user;
      }
    } catch {
      // Dự phòng dùng user truyền vào nếu mất kết nối tạm thời
    }
  }

  const descriptors = [];
  const rawEmb = resolvedUser?.face_embedding;
  if (rawEmb) {
    try {
      const parsed = typeof rawEmb === 'string' ? JSON.parse(rawEmb) : rawEmb;
      if (Array.isArray(parsed)) {
        if (parsed.length === 128 && typeof parsed[0] === 'number') {
          descriptors.push(parsed);
        } else if (Array.isArray(parsed[0])) {
          parsed.forEach((vec) => {
            if (Array.isArray(vec) && vec.length === 128) descriptors.push(vec);
          });
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const profileImageUrl = resolvedUser?.profile_image_url || '';
  if (profileImageUrl) {
    try {
      const fromUrl = await extractReferenceDescriptorsFromUrl(profileImageUrl);
      if (Array.isArray(fromUrl)) {
        fromUrl.forEach((vec) => {
          if (Array.isArray(vec) && vec.length === 128) {
            descriptors.push(vec);
          }
        });
      }
    } catch {
      // ignore URL extract error if face_embedding already exists
    }
  }

  return {
    descriptors,
    profileImageUrl,
    hasProfile: descriptors.length > 0
  };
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
  // Thu nhỏ khung hình Full HD về <= 416px trước khi đẩy lên GPU (giảm ~10 lần dữ liệu texture)
  // giúp bám khung mặt chỉ ~5-9ms/nhịp, đủ nhanh để chạy 20+ lần/giây mà không giật video
  const { input, scaleX, scaleY } = prepareMediaForFaceApi(videoElement, 416, 'track');
  const raw = await faceapi.detectAllFaces(
    input,
    new faceapi.TinyFaceDetectorOptions({ inputSize: 192, scoreThreshold: 0.36 })
  );
  if (!raw || raw.length === 0) {
    return { faceCount: 0, boxes: [] };
  }
  return {
    faceCount: raw.length,
    boxes: raw.map((d) => ({
      x: d.box.x * scaleX,
      y: d.box.y * scaleY,
      width: d.box.width * scaleX,
      height: d.box.height * scaleY
    }))
  };
}

/**
 * Kiểm tra nhanh 1 khung hình webcam thời gian thực (~35-60ms):
 * - 0 khuôn mặt -> báo NO_FACE tức thì (~12ms)
 * - >= 2 khuôn mặt -> báo MULTIPLE_FACES tức thì (~15ms)
 * - 1 khuôn mặt -> đối chiếu 128-D với Full 68 Landmarks + trả về tọa độ khung mặt để vẽ overlay
 */
export async function verifyVideoFrameRealtime(videoElement, referenceDescriptors = [], options = {}) {
  if (!videoElement || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
    return { status: 'checking', faceCount: 0, boxes: [], message: 'Đang khởi tạo khung hình Camera...' };
  }

  await loadFaceModels();
  const faceapi = faceapiMod;

  const detectorOpts = new faceapi.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.38
  });

  const validRefs = Array.isArray(referenceDescriptors)
    ? referenceDescriptors.filter((d) => Array.isArray(d) && d.length === 128)
    : [];

  const needDescriptor = validRefs.length > 0 || Boolean(options.alwaysExtractDescriptor);

  // Thu nhỏ khung hình HD về <= 640px (vẫn đủ nét cho ResNet 128-D) để tăng tốc tải texture GPU
  const { input, scaleX, scaleY } = prepareMediaForFaceApi(videoElement, 640, 'verify');

  // Chạy 1 lượt duy nhất (Full 68 Landmarks cho độ căn chỉnh khuôn mặt tối ưu)
  const detections = needDescriptor
    ? await faceapi
        .detectAllFaces(input, detectorOpts)
        .withFaceLandmarks(false)
        .withFaceDescriptors()
    : await faceapi.detectAllFaces(input, detectorOpts);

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
    return { x: b.x * scaleX, y: b.y * scaleY, width: b.width * scaleX, height: b.height * scaleY };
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
    const liveVec = detections[0]?.descriptor ? Array.from(detections[0].descriptor) : null;
    return {
      status: 'match',
      faceCount: 1,
      distance: null,
      similarity: null,
      boxes,
      descriptor: liveVec,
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
