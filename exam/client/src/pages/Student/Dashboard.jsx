import React, { useState, useEffect, useMemo, useRef } from 'react';
import { apiRequest } from '../../services/api';
import { captureFrameFromVideo, captureDownscaledCanvas, buildNormalizedDetections } from '../../services/vision';
import {
  loadFaceModels,
  extractFaceDescriptor,
  extractReferenceDescriptorsFromUrl,
  verifyVideoFrameRealtime,
  trackFaceBoxesFast,
  createFaceStabilityTracker
} from '../../services/faceRecognition';
import {
  loadObjectDetectionModel,
  detectPhonesInFrame,
  createPhoneStabilityTracker,
  isYoloLikelyOnline
} from '../../services/objectDetection';
import ChangePasswordModal from '../../components/ChangePasswordModal';
import AttemptDetailModal from '../../components/AttemptDetailModal';
import DetectionOverlay from '../../components/DetectionOverlay';
import './Dashboard.css';

export default function StudentDashboard({ authData, onStartExam, onLogout }) {
  // Navigation active tab: 'open_exams' | 'upcoming' | 'history' | 'rules'
  const [activeTab, setActiveTab] = useState('open_exams');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      return true;
    }
    return false;
  });

  const [showChangePassword, setShowChangePassword] = useState(false);
  const [selectedAttemptId, setSelectedAttemptId] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Search filter
  const [searchQuery, setSearchQuery] = useState('');

  // 1. Thông tin thí sinh
  const studentInfo = useMemo(() => {
    const user = authData?.user || authData?.student || {};
    return {
      id: user.id || 1,
      username: user.username || user.studentCode || 'SV2026001',
      full_name: user.full_name || user.fullName || user.username || 'Thí sinh',
      email: user.email || 'sv2026001@student.edu.vn',
      role_name: 'Thí sinh',
      profile_image_url: user.profile_image_url || '',
      token: authData?.token || ''
    };
  }, [authData]);

  // 1b. Hồ sơ khuôn mặt lần đầu (chỉ sinh viên cập nhật 1 lần, về sau chỉ Giảng viên được đổi)
  const [profileImageUrl, setProfileImageUrl] = useState(studentInfo.profile_image_url || '');
  const [profileRefDescriptors, setProfileRefDescriptors] = useState([]);
  const [faceModelsReady, setFaceModelsReady] = useState(false);
  const [phoneModelReady, setPhoneModelReady] = useState(false);
  const [profileChecked, setProfileChecked] = useState(false);
  const [showFaceEnrollModal, setShowFaceEnrollModal] = useState(false);
  const [enrollCameraActive, setEnrollCameraActive] = useState(false);
  const [enrollCapturedImage, setEnrollCapturedImage] = useState('');
  const [enrollFaceSignature, setEnrollFaceSignature] = useState(null);
  const [enrollError, setEnrollError] = useState('');
  const [enrollSaving, setEnrollSaving] = useState(false);
  const [enrollAnalyzing, setEnrollAnalyzing] = useState(false);
  const enrollVideoRef = useRef(null);
  const enrollStreamRef = useRef(null);
  const enrollFileInputRef = useRef(null);

  // 2. Danh sách ca thi từ API
  const [allSessions, setAllSessions] = useState([]);

  // 3. Lịch sử bài thi đã nộp
  const [recentAttempts, setRecentAttempts] = useState([]);

  // 4. Fetch danh sách ca thi, lịch sử thi & trạng thái ảnh hồ sơ từ backend
  const fetchStudentData = async () => {
    setErrorMsg('');
    try {
      const [sesData, attData, meData] = await Promise.allSettled([
        apiRequest('/exam/sessions', { token: studentInfo.token }),
        apiRequest('/exam/attempts', { token: studentInfo.token }),
        apiRequest('/auth/me', { token: studentInfo.token })
      ]);

      if (sesData.status === 'fulfilled' && Array.isArray(sesData.value?.sessions)) {
        setAllSessions(sesData.value.sessions);
      }
      if (attData.status === 'fulfilled' && Array.isArray(attData.value?.attempts)) {
        setRecentAttempts(attData.value.attempts);
      }
      if (meData.status === 'fulfilled' && meData.value?.user) {
        const imgUrl = meData.value.user.profile_image_url || '';
        setProfileImageUrl(imgUrl);
        if (meData.value.user.face_embedding) {
          try {
            const parsedSig = typeof meData.value.user.face_embedding === 'string'
              ? JSON.parse(meData.value.user.face_embedding)
              : meData.value.user.face_embedding;
            // Chỉ nhận vector 128-D chuẩn từ ResNet (bỏ qua vector 80-D cũ nếu có)
            if (Array.isArray(parsedSig) && parsedSig.length === 128) {
              setProfileRefDescriptors((prev) => (prev.length > 0 ? prev : [parsedSig]));
            }
          } catch {}
        }
        setProfileChecked(true);
        if (!imgUrl) {
          setShowFaceEnrollModal(true);
        }
        try {
          const raw = sessionStorage.getItem('examguard.student');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.user) {
              parsed.user.profile_image_url = imgUrl || null;
              sessionStorage.setItem('examguard.student', JSON.stringify(parsed));
            }
          }
        } catch {}
      } else {
        setProfileChecked(true);
      }
    } catch {
      setProfileChecked(true);
    }
  };

  useEffect(() => {
    fetchStudentData();
  }, [studentInfo.token]);

  // Phân loại ca thi
  const openSessions = useMemo(() => {
    let list = allSessions.filter((s) => s.status === 'OPEN' || s.is_active === true || s.is_active === 1);
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.session_code?.toLowerCase().includes(q) ||
          s.title?.toLowerCase().includes(q) ||
          s.subject_name?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [allSessions, searchQuery]);

  const upcomingSessions = useMemo(() => {
    let list = allSessions.filter((s) => s.status === 'UPCOMING' || s.status === 'UPCOMING_SCHEDULE');
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.session_code?.toLowerCase().includes(q) ||
          s.title?.toLowerCase().includes(q) ||
          s.subject_name?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [allSessions, searchQuery]);

  // Thống kê điểm và ca thi
  const stats = useMemo(() => {
    const completedCount = recentAttempts.length;
    const totalParticipated = completedCount + openSessions.length;
    const avgScore =
      completedCount > 0
        ? (
            recentAttempts.reduce((sum, item) => sum + Number(item.total_score || 0), 0) / completedCount
          ).toFixed(1)
        : '0.0';

    return {
      totalParticipated,
      completedCount,
      openCount: openSessions.length,
      upcomingCount: upcomingSessions.length,
      averageScore: avgScore
    };
  }, [recentAttempts, openSessions, upcomingSessions]);

  // Xử lý vào ca thi
  const handleEnterExam = (examItem) => {
    if (onStartExam) {
      onStartExam(examItem);
    }
  };

  // State kiểm tra thiết bị Webcam, đối chiếu khuôn mặt & phát hiện điện thoại trực tiếp
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraFaceCheck, setCameraFaceCheck] = useState({ status: 'idle', message: '', similarity: null });
  const [cameraPhoneCheck, setCameraPhoneCheck] = useState({ status: 'idle', message: '', confidence: 0, count: 0, engine: '' });
  // Chỉ cập nhật React state khi nội dung thực sự thay đổi -> vòng AI chạy 15-20 lần/giây mà không re-render thừa
  const setFaceCheckIfChanged = (next) =>
    setCameraFaceCheck((prev) =>
      prev.status === next.status && prev.message === next.message && prev.similarity === next.similarity
        ? prev
        : next
    );
  const setPhoneCheckIfChanged = (next) =>
    setCameraPhoneCheck((prev) =>
      prev.status === next.status &&
      prev.message === next.message &&
      prev.confidence === next.confidence &&
      prev.count === next.count &&
      prev.engine === next.engine
        ? prev
        : next
    );
  const videoRef = useRef(null);
  const testCamOverlayRef = useRef(null);
  const streamRef = useRef(null);
  const profileRefDescriptorsRef = useRef([]);
  const faceTrackerRef = useRef(createFaceStabilityTracker());
  const phoneTrackerRef = useRef(createPhoneStabilityTracker());

  // Chỉ tải mô hình AI & trích xuất vector ảnh hồ sơ KHI người dùng bật Camera thử nghiệm
  // Tránh làm đơ giao diện lúc mới vào Dashboard
  useEffect(() => {
    if (!cameraActive || activeTab !== 'rules') return;
    let cancelled = false;

    const prepareModels = async () => {
      try {
        await loadFaceModels();
        if (!cancelled) setFaceModelsReady(true);

        if (profileImageUrl && profileRefDescriptorsRef.current.length === 0) {
          const descs = await extractReferenceDescriptorsFromUrl(profileImageUrl);
          if (!cancelled && Array.isArray(descs) && descs.length > 0) {
            setProfileRefDescriptors(descs);
            profileRefDescriptorsRef.current = descs;
          }
        }
      } catch (err) {
        console.warn('Không thể tải mô hình nhận diện 128-D:', err?.message);
      }

      // Nhường luồng UI 1 nhịp trước khi nạp tiếp mô hình phát hiện điện thoại
      await new Promise((r) => setTimeout(r, 120));
      if (cancelled) return;

      try {
        await loadObjectDetectionModel();
        if (!cancelled) setPhoneModelReady(true);
      } catch (err) {
        console.warn('Không thể tải mô hình phát hiện điện thoại:', err?.message);
      }
    };

    prepareModels();
    return () => {
      cancelled = true;
    };
  }, [cameraActive, activeTab, profileImageUrl]);

  // Ref lưu trạng thái mục tiêu & tọa độ nội suy 60fps để cả khung khuôn mặt và khung điện thoại di chuyển mượt mà
  const overlayTargetRef = useRef({ face: null, phone: null });
  const smoothFaceBoxesRef = useRef([]);
  const smoothPhoneBoxesRef = useRef([]);

  const clearOverlayCanvas = () => {
    overlayTargetRef.current = { face: null, phone: null };
    smoothFaceBoxesRef.current = [];
    smoothPhoneBoxesRef.current = [];
    testCamOverlayRef.current?.updateDetections([], 640, 480);
  };

  useEffect(() => {
    profileRefDescriptorsRef.current = profileRefDescriptors;
  }, [profileRefDescriptors]);

  const startCameraTest = async () => {
    setCameraError('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Trình duyệt chặn Camera do đang truy cập qua HTTP mạng LAN. Hãy mở chrome://flags và thêm URL vào mục Insecure origins treated as secure.');
        setCameraActive(false);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          facingMode: 'user',
          frameRate: { ideal: 60 }
        },
        audio: true
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
      faceTrackerRef.current.reset();
      phoneTrackerRef.current.reset();
      setFaceCheckIfChanged({
        status: 'checking',
        message: 'Đang kiểm tra và đối chiếu khuôn mặt với ảnh hồ sơ...',
        similarity: null
      });
      setPhoneCheckIfChanged({
        status: 'checking',
        message: 'Đang khởi động AI phát hiện điện thoại...',
        confidence: 0,
        count: 0,
        engine: ''
      });
      setStatusMsg('Camera và Microphone hoạt động bình thường! Thiết bị đã sẵn sàng cho phòng thi AI.');
    } catch (err) {
      setCameraError('Không thể truy cập Camera/Microphone: ' + (err.message || 'Vui lòng cấp quyền trong trình duyệt.'));
      setCameraActive(false);
    }
  };

  const stopCameraTest = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    clearOverlayCanvas();
    faceTrackerRef.current.reset();
    phoneTrackerRef.current.reset();
    setCameraActive(false);
    setFaceCheckIfChanged({ status: 'idle', message: '', similarity: null });
    setPhoneCheckIfChanged({ status: 'idle', message: '', confidence: 0, count: 0, engine: '' });
  };

  // Tách 2 luồng độc lập:
  // - Luồng A (Khuôn mặt ~130ms/nhịp, đối chiếu 128-D mỗi 5 nhịp) -> bám mặt siêu mượt kể cả khi cầm điện thoại
  // - Luồng B (Điện thoại ~200ms khi YOLO26 online, ~380ms khi COCO-SSD dự phòng) -> không chặn luồng khuôn mặt
  useEffect(() => {
    if (!cameraActive || activeTab !== 'rules') return;
    let cancelled = false;
    let faceTimerId = null;
    let phoneTimerId = null;
    let faceTick = 0;
    let lastFullVerifyAt = 0;
    let webglBusy = false;
    let lastSmoothFace = null;
    let lastSmoothPhone = null;
    let phoneAlertCount = 0;
    let wasPhoneDetected = false;

    const pushTestCamOverlay = (video) => {
      if (!video || !testCamOverlayRef.current) return;
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const dets = buildNormalizedDetections(lastSmoothFace, lastSmoothPhone, vw, vh);
      testCamOverlayRef.current.updateDetections(dets, vw, vh);
    };

    const runFaceLoop = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && !webglBusy) {
        webglBusy = true;
        try {
          if (Date.now() - lastFullVerifyAt >= 600) {
            const rawFace = await verifyVideoFrameRealtime(video, profileRefDescriptorsRef.current);
            lastFullVerifyAt = Date.now();
            if (!cancelled && rawFace) {
              lastSmoothFace = faceTrackerRef.current.evaluate(rawFace);
              overlayTargetRef.current.face = lastSmoothFace;
              pushTestCamOverlay(video);
              setFaceCheckIfChanged({
                status: lastSmoothFace.status || 'checking',
                message: lastSmoothFace.message || '',
                similarity: typeof lastSmoothFace.similarity === 'number' ? lastSmoothFace.similarity : null
              });
            }
          } else {
            const fast = await trackFaceBoxesFast(video);
            if (!cancelled && fast) {
              if (fast.faceCount === 0) {
                lastSmoothFace = faceTrackerRef.current.evaluate({
                  status: 'no_face',
                  faceCount: 0,
                  boxes: [],
                  similarity: 0,
                  message: 'Không phát hiện khuôn mặt trong khung hình! Vui lòng ngồi chính diện trước camera.'
                });
                overlayTargetRef.current.face = lastSmoothFace;
                pushTestCamOverlay(video);
                setFaceCheckIfChanged({
                  status: 'no_face',
                  message: lastSmoothFace.message,
                  similarity: 0
                });
              } else if (fast.faceCount >= 2) {
                lastSmoothFace = faceTrackerRef.current.evaluate({
                  status: 'multiple_faces',
                  faceCount: fast.faceCount,
                  boxes: fast.boxes,
                  similarity: 0,
                  message: `Cảnh báo: Phát hiện ${fast.faceCount} người trong khung hình! Quy chế chỉ cho phép 1 thí sinh duy nhất.`
                });
                overlayTargetRef.current.face = lastSmoothFace;
                pushTestCamOverlay(video);
                setFaceCheckIfChanged({
                  status: 'multiple_faces',
                  message: lastSmoothFace.message,
                  similarity: 0
                });
              } else if (lastSmoothFace && fast.boxes.length === 1) {
                lastSmoothFace = { ...lastSmoothFace, boxes: fast.boxes };
                overlayTargetRef.current.face = lastSmoothFace;
                pushTestCamOverlay(video);
              }
            }
          }
          faceTick += 1;
        } catch {
          // Chờ mô hình nạp xong
        } finally {
          webglBusy = false;
        }
      }
      if (!cancelled) {
        faceTimerId = setTimeout(runFaceLoop, 50);
      }
    };

    const runPhoneLoop = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const useYoloServer = isYoloLikelyOnline();

      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        if (!useYoloServer && webglBusy) {
          phoneTimerId = setTimeout(runPhoneLoop, 90);
          return;
        }
        if (!useYoloServer) webglBusy = true;
        try {
          const rawPhone = await detectPhonesInFrame(video);
          if (!cancelled && rawPhone) {
            lastSmoothPhone = phoneTrackerRef.current.evaluate(rawPhone);
            overlayTargetRef.current.phone = lastSmoothPhone;
            pushTestCamOverlay(video);
            if (lastSmoothPhone.phoneDetected && !wasPhoneDetected) {
              phoneAlertCount += 1;
            }
            wasPhoneDetected = Boolean(lastSmoothPhone.phoneDetected);

            if (lastSmoothPhone.phoneDetected) {
              setPhoneCheckIfChanged({
                status: 'detected',
                message: lastSmoothPhone.message,
                confidence: lastSmoothPhone.maxConfidence || 0,
                count: phoneAlertCount,
                engine: lastSmoothPhone.engine || ''
              });
            } else {
              setPhoneCheckIfChanged({
                status: 'clear',
                message: 'Không phát hiện điện thoại trong khung hình.',
                confidence: 0,
                count: phoneAlertCount,
                engine: lastSmoothPhone.engine || ''
              });
            }
          }
        } catch {
          // Chờ mô hình nạp xong
        } finally {
          if (!useYoloServer) webglBusy = false;
        }
      }

      if (!cancelled) {
        phoneTimerId = setTimeout(runPhoneLoop, isYoloLikelyOnline() ? 40 : 300);
      }
    };

    faceTimerId = setTimeout(runFaceLoop, 180);
    phoneTimerId = setTimeout(runPhoneLoop, 320);

    return () => {
      cancelled = true;
      if (faceTimerId) clearTimeout(faceTimerId);
      if (phoneTimerId) clearTimeout(phoneTimerId);
    };
  }, [cameraActive, activeTab]);

  const stopEnrollCamera = () => {
    if (enrollStreamRef.current) {
      enrollStreamRef.current.getTracks().forEach((track) => track.stop());
      enrollStreamRef.current = null;
    }
    if (enrollVideoRef.current) {
      enrollVideoRef.current.srcObject = null;
    }
    setEnrollCameraActive(false);
  };

  const startEnrollCamera = async () => {
    setEnrollError('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setEnrollError('Trình duyệt không hỗ trợ mở Camera. Bạn có thể chọn "Tải ảnh từ máy" để cập nhật ảnh hồ sơ.');
        setEnrollCameraActive(false);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          facingMode: 'user',
          frameRate: { ideal: 60 }
        },
        audio: false
      });
      enrollStreamRef.current = stream;
      if (enrollVideoRef.current) {
        enrollVideoRef.current.srcObject = stream;
      }
      setEnrollCameraActive(true);
    } catch (err) {
      setEnrollError('Không thể bật Camera: ' + (err.message || 'Vui lòng cấp quyền Camera hoặc tải ảnh từ máy.'));
      setEnrollCameraActive(false);
    }
  };

  useEffect(() => {
    if (showFaceEnrollModal && !enrollCapturedImage) {
      startEnrollCamera();
      // Tải sẵn mô hình nhận diện khuôn mặt 128-D ở nền ngay khi mở modal
      // để khi người dùng bấm "Chụp ảnh hồ sơ" không bị khựng/lag
      loadFaceModels().catch(() => {});
    } else if (!showFaceEnrollModal) {
      stopEnrollCamera();
    }
  }, [showFaceEnrollModal, enrollCapturedImage]);

  const handleCaptureEnrollPhoto = async () => {
    if (enrollAnalyzing) return;
    setEnrollError('');
    const videoEl = enrollVideoRef.current;
    if (!videoEl || !enrollCameraActive || videoEl.readyState < 2) {
      setEnrollError('Camera chưa sẵn sàng. Vui lòng bật Camera hoặc tải ảnh từ máy.');
      return;
    }

    // Chụp ngay khung hình chất lượng tối đa (<= 1920px, 0.94) và canvas phân tích AI gọn (<= 480px)
    const imgData = captureFrameFromVideo(videoEl, 1920, 0.94);
    const frozenCanvas = captureDownscaledCanvas(videoEl, 480);
    if (!imgData || !frozenCanvas) {
      setEnrollError('Không thể chụp ảnh từ Camera. Vui lòng thử lại.');
      return;
    }

    setEnrollAnalyzing(true);
    try {
      videoEl.pause();
    } catch {
      // ignore
    }

    // Nhường 1 khung hình để trình duyệt kịp vẽ trạng thái "Đang phân tích..." trước khi chạy WebGL
    await new Promise((resolve) => requestAnimationFrame(resolve));

    try {
      let analysis = await extractFaceDescriptor(frozenCanvas, { inputSize: 224, scoreThreshold: 0.4 });
      if (analysis.faceCount === 0 || !analysis.descriptor) {
        analysis = await extractFaceDescriptor(frozenCanvas, { inputSize: 320, scoreThreshold: 0.35 });
      }
      if (analysis.faceCount === 0 || !analysis.descriptor) {
        setEnrollError('Không phát hiện rõ khuôn mặt trong khung hình. Vui lòng ngồi ngay ngắn, đủ ánh sáng và chụp lại.');
        try {
          videoEl.play().catch(() => {});
        } catch {}
        return;
      }
      if (analysis.faceCount >= 2) {
        setEnrollError('Phát hiện nhiều hơn 1 khuôn mặt trong khung hình. Vui lòng chỉ có một mình bạn khi chụp ảnh hồ sơ.');
        try {
          videoEl.play().catch(() => {});
        } catch {}
        return;
      }
      setEnrollCapturedImage(imgData);
      setEnrollFaceSignature(analysis.descriptor);
      stopEnrollCamera();
    } catch (err) {
      setEnrollError('Lỗi phân tích khuôn mặt: ' + (err?.message || 'Vui lòng thử lại.'));
      try {
        videoEl.play().catch(() => {});
      } catch {}
    } finally {
      setEnrollAnalyzing(false);
    }
  };

  const handleEnrollFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEnrollError('');
    if (!file.type.startsWith('image/')) {
      setEnrollError('Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setEnrollError('Dung lượng ảnh quá lớn (tối đa 4MB).');
      return;
    }
    setEnrollAnalyzing(true);
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = async () => {
        try {
          const compactCanvas = captureDownscaledCanvas(img, 800);
          const compactDataUrl = compactCanvas
            ? compactCanvas.toDataURL('image/jpeg', 0.84)
            : rawDataUrl;
          stopEnrollCamera();
          setEnrollCapturedImage(compactDataUrl);

          const analysisCanvas = captureDownscaledCanvas(img, 480) || img;
          const analysis = await extractFaceDescriptor(analysisCanvas, { inputSize: 224, scoreThreshold: 0.38 });
          if (analysis.faceCount === 1 && analysis.descriptor) {
            setEnrollFaceSignature(analysis.descriptor);
          } else {
            setEnrollFaceSignature(null);
          }
        } catch {
          setEnrollFaceSignature(null);
        } finally {
          setEnrollAnalyzing(false);
        }
      };
      img.onerror = () => {
        setEnrollError('Không thể đọc tệp ảnh đã chọn.');
        setEnrollAnalyzing(false);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRetakeEnrollPhoto = () => {
    setEnrollError('');
    setEnrollCapturedImage('');
    setEnrollFaceSignature(null);
  };

  const handleSaveEnrollPhoto = async () => {
    if (!enrollCapturedImage) return;
    setEnrollSaving(true);
    setEnrollError('');
    try {
      const res = await apiRequest('/auth/face-profile', {
        method: 'POST',
        token: studentInfo.token,
        body: {
          imageBase64: enrollCapturedImage,
          faceEmbedding: enrollFaceSignature
        }
      });
      const savedUrl = res?.profile_image_url || '';
      setProfileImageUrl(savedUrl);
      if (Array.isArray(enrollFaceSignature) && enrollFaceSignature.length === 128) {
        setProfileRefDescriptors([enrollFaceSignature]);
      }
      try {
        const raw = sessionStorage.getItem('examguard.student');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.user) {
            parsed.user.profile_image_url = savedUrl;
            sessionStorage.setItem('examguard.student', JSON.stringify(parsed));
          }
        }
      } catch {}
      stopEnrollCamera();
      setEnrollCapturedImage('');
      setShowFaceEnrollModal(false);
      setStatusMsg('Đã lưu ảnh hồ sơ khuôn mặt lần đầu thành công! Về sau chỉ Giảng viên mới có thể thay đổi.');
    } catch (err) {
      setEnrollError(err.message || 'Không thể lưu ảnh hồ sơ khuôn mặt.');
    } finally {
      setEnrollSaving(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'rules') {
      stopCameraTest();
    }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      stopCameraTest();
      stopEnrollCamera();
    };
  }, []);

  const navItems = [
    {
      key: 'open_exams',
      label: 'Ca thi trực tuyến',
      count: openSessions.length,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
          <polygon points="5 3 19 12 5 21 5 3" />
        </svg>
      )
    },
    {
      key: 'upcoming',
      label: 'Lịch thi sắp tới',
      count: upcomingSessions.length,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
          <rect x="3" y="5" width="18" height="16" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      )
    },
    {
      key: 'history',
      label: 'Lịch sử & Kết quả thi',
      count: recentAttempts.length,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      )
    },
    {
      key: 'rules',
      label: 'Kiểm tra thiết bị & Quy chế',
      count: null,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      )
    }
  ];

  return (
    <div className="eg-dashboard eg-shell">
      {/* Mobile Drawer Backdrop */}
      {!sidebarCollapsed && (
        <div
          className="eg-sidebar-backdrop"
          onClick={() => setSidebarCollapsed(true)}
          aria-hidden="true"
        />
      )}

      {/* ===== Sidebar Điều hướng bên trái ===== */}
      <aside className={`eg-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
        <div className="eg-brand">
          <span className="eg-brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter">
              <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
              <path d="M8.5 12l2.5 2.5 4.5-5" />
            </svg>
          </span>
          {!sidebarCollapsed && (
            <span className="eg-brand-text">
              <strong>Hệ thống khảo thí</strong>
              <small>Khu vực thí sinh</small>
            </span>
          )}
          <button
            type="button"
            className="eg-btn-close-drawer-mobile"
            onClick={() => setSidebarCollapsed(true)}
            title="Đóng menu"
            aria-label="Đóng menu trên điện thoại"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav className="eg-nav" aria-label="Chức năng chính">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`eg-nav-btn ${activeTab === item.key ? 'is-active' : ''}`}
              aria-current={activeTab === item.key ? 'page' : undefined}
              onClick={() => {
                setActiveTab(item.key);
                if (typeof window !== 'undefined' && window.innerWidth <= 960) {
                  setSidebarCollapsed(true);
                }
              }}
              title={sidebarCollapsed ? `${item.label} ${typeof item.count === 'number' ? `(${item.count})` : ''}` : undefined}
            >
              {item.icon}
              {!sidebarCollapsed && <span className="eg-nav-label">{item.label}</span>}
              {!sidebarCollapsed && typeof item.count === 'number' && (
                <span className="eg-nav-count">{item.count}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="eg-sidebar-bottom-actions">
          <button
            type="button"
            className="eg-sidebar-toggle-row"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? "Mở rộng thanh menu" : "Thu gọn thanh menu"}
            aria-label="Đóng mở thanh menu"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {sidebarCollapsed ? (
                <>
                  <polyline points="13 17 18 12 13 7" />
                  <polyline points="6 17 11 12 6 7" />
                </>
              ) : (
                <>
                  <polyline points="11 17 6 12 11 7" />
                  <polyline points="18 17 13 12 18 7" />
                </>
              )}
            </svg>
            {!sidebarCollapsed && <span>Thu gọn thanh menu</span>}
          </button>

          <button
            type="button"
            onClick={() => setShowChangePassword(true)}
            className="eg-sidebar-pwd-btn"
            title={sidebarCollapsed ? "Đổi mật khẩu" : "Đổi mật khẩu tài khoản"}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            {!sidebarCollapsed && <span>Đổi mật khẩu</span>}
          </button>

          <button type="button" onClick={onLogout} className="eg-dashboard-logout" title={sidebarCollapsed ? "Đăng xuất" : undefined}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            {!sidebarCollapsed && <span>Đăng xuất</span>}
          </button>

          <button
            type="button"
            className="eg-sidebar-close-mobile-row"
            onClick={() => setSidebarCollapsed(true)}
            title="Đóng menu trên điện thoại"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            <span>Đóng menu</span>
          </button>
        </div>
      </aside>

      {/* ===== Khu vực nội dung chính ===== */}
      <main className="eg-main">
        {/* 1. Header trên cùng: Ảnh đại diện, Tên và Mã sinh viên */}
        <div className="eg-student-top-card">
          <div className="eg-student-identity-block">
            <div className={`eg-student-avatar-wrap ${profileImageUrl ? 'is-verified' : 'is-missing'}`}>
              {profileImageUrl ? (
                <img
                  src={profileImageUrl}
                  alt={`Ảnh hồ sơ ${studentInfo.full_name}`}
                  className="eg-student-avatar-img"
                />
              ) : (
                <div className="eg-student-avatar-placeholder" aria-hidden="true">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </div>
              )}
              <span
                className={`eg-student-avatar-dot ${profileImageUrl ? 'ok' : 'warn'}`}
                title={profileImageUrl ? 'Đã xác thực ảnh hồ sơ' : 'Chưa cập nhật ảnh hồ sơ'}
              />
            </div>

            <div className="eg-dashboard-welcome">
              <h1 className="eg-dashboard-title">{studentInfo.full_name}</h1>
              <div className="eg-student-meta-row">
                <span>Mã SV: <strong>{studentInfo.username}</strong></span>
              </div>
            </div>
          </div>
        </div>

        {/* Thanh chuyển tab trực tiếp trên điện thoại (Không cần bấm menu 3 gạch) */}
        <div className="eg-mobile-nav-tabs">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`eg-mobile-tab-btn ${activeTab === item.key ? 'is-active' : ''}`}
              onClick={() => setActiveTab(item.key)}
            >
              <span className="eg-mobile-tab-label">{item.label}</span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="eg-mobile-tab-count">({item.count})</span>
              )}
            </button>
          ))}
        </div>

        {/* Global alert notifications */}
        {statusMsg && (
          <div className="eg-dashboard-alert-banner is-success" role="status">
            <span>{statusMsg}</span>
            <button type="button" onClick={() => setStatusMsg('')} className="eg-banner-close" aria-label="Đóng thông báo">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="eg-dashboard-alert-banner is-error" role="alert">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg('')} className="eg-banner-close" aria-label="Đóng thông báo">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        )}

        {/* 2. DÃY THỐNG KÊ (STATS ROW - 5 CỘT ĐỀU 100% CHIỀU NGANG) */}
        <section className="eg-dashboard-stats eg-student-stats" aria-label="Thống kê học tập">
          <div className="eg-dashboard-stat eg-stat-total">
            <span className="eg-dashboard-stat-label">Tổng bài thi tham gia</span>
            <strong>{stats.totalParticipated}</strong>
          </div>
          <div className="eg-dashboard-stat eg-stat-online eg-stat-highlight">
            <span className="eg-dashboard-stat-label">
              <span className="eg-live-pulse-dot" style={{ display: 'inline-block', marginRight: '6px' }} />
              Ca thi đang mở
            </span>
            <strong style={{ color: '#059669' }}>{stats.openCount}</strong>
          </div>
          <div className="eg-dashboard-stat eg-stat-offline">
            <span className="eg-dashboard-stat-label">Lịch thi sắp tới</span>
            <strong>{stats.upcomingCount}</strong>
          </div>
          <div className="eg-dashboard-stat eg-stat-submitted">
            <span className="eg-dashboard-stat-label">Bài thi đã hoàn thành</span>
            <strong>{stats.completedCount}</strong>
          </div>
          <div className="eg-dashboard-stat eg-stat-score">
            <span className="eg-dashboard-stat-label">Điểm TB tích lũy</span>
            <strong style={{ color: 'var(--eg-accent, #1a66e0)' }}>{stats.averageScore}đ</strong>
          </div>
        </section>

      {/* =========================================================================
          TAB 1: CA THI TRỰC TUYẾN & VÀO THI NGAY
          ========================================================================= */}
      {activeTab === 'open_exams' && (
        <div className="eg-tab-content">
          <section className="eg-panel">
            <div className="eg-dashboard-roster-header">
              <div>
                <h2 className="eg-dashboard-section-title">Danh sách ca thi đang mở</h2>
                <p className="eg-dashboard-roster-description">
                  Chọn phòng thi bạn được phân công và nhấn <strong>"Vào phòng thi ngay"</strong> để xác thực khuôn mặt và làm bài.
                </p>
              </div>
              <span className="eg-dashboard-roster-count">{openSessions.length} ca thi đang mở</span>
            </div>

            {/* Toolbar tìm kiếm */}
            <div className="eg-dashboard-roster-toolbar">
              <div className="eg-dashboard-search-wrap">
                <svg className="eg-dashboard-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  className="eg-dashboard-search-input"
                  placeholder="Tìm theo mã ca thi (EXAM88), môn học, tiêu đề..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="eg-dashboard-search-clear" onClick={() => setSearchQuery('')} aria-label="Xóa nội dung tìm kiếm">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            {openSessions.length === 0 ? (
              <p className="eg-dashboard-empty">
                Hiện tại không có ca thi nào đang mở. Vui lòng kiểm tra lại lịch thi hoặc liên hệ giám thị.
              </p>
            ) : (
              <div className="eg-student-open-sessions-grid">
                {openSessions.map((ses) => {
                  const sec = ses.security_config || {};
                  const matchedAttempt = recentAttempts.find(
                    (a) =>
                      (ses.session_id && String(a.session_id) === String(ses.session_id)) ||
                      (ses.id && String(a.session_id) === String(ses.id)) ||
                      (ses.session_code && a.session_code === ses.session_code)
                  );
                  const attStatus = matchedAttempt?.status || null;
                  const isForceSubmitted = attStatus === 'FORCE_SUBMITTED';
                  const isSubmitted = attStatus === 'SUBMITTED';
                  const isInProgress = attStatus === 'IN_PROGRESS';
                  const isFinished = isSubmitted || isForceSubmitted;
                  const matchedAttemptId = matchedAttempt?.attempt_id || matchedAttempt?.id;

                  return (
                    <div key={ses.id || ses.session_id} className="eg-student-session-card">
                      <div className="eg-student-card-top">
                        <span className="eg-session-code-tag">{ses.session_code}</span>
                        {isForceSubmitted ? (
                          <span className="eg-status-tag is-force-submitted">Bị thu bài</span>
                        ) : isSubmitted ? (
                          <span className="eg-status-tag is-submitted">Đã nộp bài</span>
                        ) : isInProgress ? (
                          <span className="eg-status-tag is-open">● Đang làm bài</span>
                        ) : (
                          <span className="eg-status-tag is-open">● Đang mở phòng thi</span>
                        )}
                      </div>

                      <h3 className="eg-student-card-title">{ses.title}</h3>
                      <div className="eg-student-card-subject">
                        {ses.subject_name} {ses.subject_code ? `(${ses.subject_code})` : ''}
                      </div>

                      <div className="eg-student-meta-list">
                        <div className="eg-student-meta-item">
                          <span className="eg-meta-label">Thời lượng làm bài:</span>
                          <strong>{ses.duration_minutes || 60} phút</strong>
                        </div>
                        <div className="eg-student-meta-item">
                          <span className="eg-meta-label">Số câu hỏi:</span>
                          <strong>{ses.total_questions || 20} câu</strong>
                        </div>
                        <div className="eg-student-meta-item">
                          <span className="eg-meta-label">Địa điểm / Phòng:</span>
                          <span>{ses.room || 'Phòng trực tuyến 01'}</span>
                        </div>
                        <div className="eg-student-meta-item">
                          <span className="eg-meta-label">Khung giờ ca thi:</span>
                          <span>{ses.time_range || '08:00 - 09:30'}</span>
                        </div>
                        {isFinished && matchedAttempt?.total_score != null && (
                          <div className="eg-student-meta-item">
                            <span className="eg-meta-label">Điểm ghi nhận:</span>
                            <strong>{matchedAttempt.total_score} / 10.00</strong>
                          </div>
                        )}
                      </div>

                      {/* Tiêu chí bảo mật AI */}
                      <div className="eg-student-sec-badges">
                        <span className="eg-mini-badge is-easy" title="Giám sát khuôn mặt định kỳ">
                          {sec.require_face_check !== false ? 'AI Camera' : 'Không dùng Camera'}
                        </span>
                        <span className="eg-mini-badge is-medium" title="Bắt sự kiện chuyển tab">
                          {sec.detect_tab_switch !== false ? 'Khóa chuyển tab' : 'Không khóa tab'}
                        </span>
                        <span className="eg-mini-badge is-hard" title="Bắt buộc toàn màn hình">
                          {sec.require_fullscreen !== false ? 'Toàn màn hình' : 'Chế độ cửa sổ'}
                        </span>
                      </div>

                      <div className="eg-student-card-actions">
                        {isFinished ? (
                          <button
                            type="button"
                            className="eg-student-enter-btn"
                            style={{
                              background: isForceSubmitted ? '#fef2f2' : '#f5f3ff',
                              color: isForceSubmitted ? '#991b1b' : '#6d28d9',
                              border: `1px solid ${isForceSubmitted ? '#fca5a5' : '#ddd6fe'}`
                            }}
                            onClick={() => matchedAttemptId && setSelectedAttemptId(matchedAttemptId)}
                          >
                            {isForceSubmitted ? 'Bị thu bài · Xem chi tiết' : 'Đã nộp bài · Xem chi tiết'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="eg-student-enter-btn"
                            onClick={() => handleEnterExam(ses)}
                          >
                            {isInProgress ? 'Tiếp tục làm bài →' : 'Vào phòng thi ngay →'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* =========================================================================
          TAB 2: LỊCH THI SẮP TỚI
          ========================================================================= */}
      {activeTab === 'upcoming' && (
        <div className="eg-tab-content">
          <section className="eg-panel">
            <div className="eg-dashboard-roster-header">
              <div>
                <h2 className="eg-dashboard-section-title">Lịch thi sắp diễn ra</h2>
                <p className="eg-dashboard-roster-description">
                  Theo dõi lịch thi các môn học trong học kỳ để chuẩn bị thiết bị và ôn tập kịp thời.
                </p>
              </div>
              <span className="eg-dashboard-roster-count">{upcomingSessions.length} ca thi</span>
            </div>

            {upcomingSessions.length === 0 ? (
              <p className="eg-dashboard-empty">Bạn không có lịch thi nào sắp tới.</p>
            ) : (
              <div className="eg-dashboard-roster-scroll">
                <table className="eg-dashboard-roster-table">
                  <thead>
                    <tr>
                      <th>Mã ca thi</th>
                      <th>Môn học & Ca thi</th>
                      <th>Ngày thi</th>
                      <th>Khung giờ</th>
                      <th>Thời lượng</th>
                      <th>Phòng máy</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcomingSessions.map((ses) => (
                      <tr key={ses.id || ses.session_id}>
                        <td>
                          <span className="eg-session-code-tag">{ses.session_code}</span>
                        </td>
                        <td>
                          <strong>{ses.title}</strong>
                          <div className="eg-table-subtext">{ses.subject_name}</div>
                        </td>
                        <td>{ses.exam_date || 'Chưa xếp'}</td>
                        <td>{ses.time_range || '08:00 - 09:30'}</td>
                        <td><strong>{ses.duration_minutes || 60} phút</strong></td>
                        <td>{ses.room || 'Phòng máy trực tuyến'}</td>
                        <td>
                          <span className="eg-status-tag is-upcoming">Sắp diễn ra</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* =========================================================================
          TAB 3: LỊCH SỬ BÀI THI & ĐIỂM SỐ
          ========================================================================= */}
      {activeTab === 'history' && (
        <div className="eg-tab-content">
          <section className="eg-panel">
            <div className="eg-dashboard-roster-header">
              <div>
                <h2 className="eg-dashboard-section-title">Lịch sử bài thi & Kết quả khảo thí</h2>
                <p className="eg-dashboard-roster-description">
                  Xem lại điểm số, kết quả chấm tự động của backend và thời gian nộp bài các lượt thi đã hoàn thành.
                </p>
              </div>
              <span className="eg-dashboard-roster-count">{recentAttempts.length} bài thi</span>
            </div>

            <div className="eg-dashboard-roster-scroll">
              <table className="eg-dashboard-roster-table">
                <thead>
                  <tr>
                    <th>Mã ca thi</th>
                    <th>Tên bài thi & Môn học</th>
                    <th>Thời gian nộp bài</th>
                    <th>Điểm số</th>
                    <th>Xếp loại</th>
                    <th>Trạng thái</th>
                    <th>Vi phạm AI</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAttempts.map((att) => {
                    const attId = att.attempt_id || att.id;
                    const vCount = Number(att.violation_count || 0);
                    return (
                      <tr key={attId}>
                        <td>
                          <span className="eg-session-code-tag">{att.session_code || `ATT_${attId}`}</span>
                        </td>
                        <td>
                          <strong>{att.exam_title || 'Bài thi trắc nghiệm'}</strong>
                          <div className="eg-table-subtext">{att.subject_name}</div>
                        </td>
                        <td>{att.submit_time ? new Date(att.submit_time).toLocaleString('vi-VN') : '—'}</td>
                        <td>
                          <strong style={{ fontSize: '15px', color: Number(att.total_score) >= 5.0 ? '#16a34a' : '#b42318' }}>
                            {att.total_score != null ? `${att.total_score}đ` : '—'}
                          </strong>
                        </td>
                        <td>
                          <span className={`eg-mini-badge ${Number(att.total_score) >= 5.0 ? 'is-easy' : 'is-hard'}`}>
                            {Number(att.total_score) >= 5.0 ? 'Đạt yêu cầu' : 'Chưa đạt'}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`eg-status-tag ${
                              att.status === 'FORCE_SUBMITTED'
                                ? 'is-force-submitted'
                                : att.status === 'SUBMITTED'
                                  ? 'is-submitted'
                                  : 'is-open'
                            }`}
                          >
                            {att.status === 'FORCE_SUBMITTED'
                              ? 'Bị thu bài'
                              : att.status === 'SUBMITTED'
                                ? 'Đã nộp bài'
                                : att.status_label || 'Đang làm bài'}
                          </span>
                        </td>
                        <td>
                          {vCount > 0 ? (
                            <span className="eg-mini-badge is-hard" title={`${vCount} lần bị giám sát AI cảnh báo`}>
                              {vCount} cảnh báo
                            </span>
                          ) : (
                            <span className="eg-mini-badge is-easy">
                              Không vi phạm
                            </span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="eg-session-btn-edit"
                            style={{ padding: '4px 10px', fontSize: '12px' }}
                            onClick={() => setSelectedAttemptId(attId)}
                          >
                            Xem chi tiết
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* =========================================================================
          TAB 4: KIỂM TRA THIẾT BỊ & QUY CHẾ THI AN TOÀN
          ========================================================================= */}
      {activeTab === 'rules' && (
        <div className="eg-tab-content">
          <div className="eg-dashboard-grid">
            {/* Cột trái: Khu vực Test Camera + Bảng thông báo bên dưới */}
            <div className="eg-rules-left-col">
              {/* Box 1: Khu vực Test Camera & Microphone */}
              <div className="eg-panel">
                <h2 className="eg-dashboard-section-title">Khu vực Test Camera & Microphone</h2>
                <p className="eg-dashboard-roster-description" style={{ marginBottom: '14px' }}>
                  Hệ thống yêu cầu bật Camera để giám sát khuôn mặt AI. Hãy kiểm tra thử trước khi vào phòng thi.
                </p>

                <div className={`eg-device-preview-wrap ${cameraFaceCheck.status === 'mismatch' || cameraFaceCheck.status === 'multiple_faces' || cameraPhoneCheck.status === 'detected' ? 'is-alert' : ''}`}>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`eg-device-video ${cameraActive ? 'is-active' : ''}`}
                  />
                  {cameraActive && (
                    <DetectionOverlay
                      ref={testCamOverlayRef}
                      objectFit="cover"
                      compact={false}
                      mirrored={true}
                      enabled={true}
                    />
                  )}
                  {!cameraActive && (
                    <div className="eg-device-placeholder">
                      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="1.5">
                        <path d="M23 7l-7 5 7 5V7z" />
                        <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                      </svg>
                      <span>Camera đang tắt. Bấm nút dưới để kiểm tra thử nghiệm.</span>
                    </div>
                  )}
                </div>

                {cameraActive && cameraFaceCheck.status !== 'idle' && (
                  <div className={`eg-camera-face-alert is-${cameraFaceCheck.status}`} role="status">
                    <span className="eg-camera-face-alert-dot" />
                    <div className="eg-camera-face-alert-body">
                      <div className="eg-camera-face-alert-top">
                        <strong className="eg-camera-face-alert-label">
                          {cameraFaceCheck.status === 'match' && 'Đúng khuôn mặt hồ sơ'}
                          {cameraFaceCheck.status === 'turned_away' && 'Cảnh báo: Vui lòng nhìn thẳng vào camera'}
                          {cameraFaceCheck.status === 'mismatch' && 'Cảnh báo: Sai khuôn mặt!'}
                          {cameraFaceCheck.status === 'no_face' && 'Không phát hiện người'}
                          {cameraFaceCheck.status === 'multiple_faces' && 'Cảnh báo: Nhiều người'}
                          {cameraFaceCheck.status === 'checking' && (faceModelsReady ? 'Đang đối chiếu khuôn mặt...' : 'Đang nạp mô hình AI 128-D...')}
                        </strong>
                        {cameraFaceCheck.status === 'turned_away' ? (
                          <span className="eg-camera-sim-pill">
                            Góc mặt nghiêng
                          </span>
                        ) : typeof cameraFaceCheck.similarity === 'number' && cameraFaceCheck.status !== 'no_face' ? (
                          <span className="eg-camera-sim-pill">
                            Khớp {cameraFaceCheck.similarity}%
                          </span>
                        ) : null}
                      </div>
                      <span className="eg-camera-face-alert-msg">{cameraFaceCheck.message}</span>
                    </div>
                  </div>
                )}

                {cameraActive && cameraPhoneCheck.status !== 'idle' && (
                  <div className={`eg-camera-face-alert eg-phone-alert is-phone-${cameraPhoneCheck.status}`} role="status">
                    <span className="eg-camera-face-alert-dot" />
                    <div className="eg-camera-face-alert-body">
                      <div className="eg-camera-face-alert-top">
                        <strong className="eg-camera-face-alert-label">
                          {cameraPhoneCheck.status === 'detected' && 'CẢNH BÁO: Phát hiện ĐIỆN THOẠI!'}
                          {cameraPhoneCheck.status === 'clear' && (
                            String(cameraPhoneCheck.engine || '').startsWith('YOLO')
                              ? `Giám sát điện thoại (${cameraPhoneCheck.engine} Python): An toàn`
                              : 'Giám sát điện thoại (COCO-SSD dự phòng): An toàn'
                          )}
                          {cameraPhoneCheck.status === 'checking' && (phoneModelReady ? 'Đang quét điện thoại...' : 'Đang kết nối AI phát hiện điện thoại...')}
                        </strong>
                        {cameraPhoneCheck.status === 'detected' ? (
                          <span className="eg-camera-sim-pill is-danger">
                            Tin cậy {cameraPhoneCheck.confidence}%
                          </span>
                        ) : cameraPhoneCheck.count > 0 ? (
                          <span className="eg-camera-sim-pill">
                            Đã bắt {cameraPhoneCheck.count} lần
                          </span>
                        ) : null}
                      </div>
                      <span className="eg-camera-face-alert-msg">{cameraPhoneCheck.message}</span>
                    </div>
                  </div>
                )}

                {cameraError && <div className="eg-modal-alert-error" style={{ marginTop: '10px' }}>{cameraError}</div>}

                <div className="eg-device-actions">
                  {!cameraActive ? (
                    <button type="button" className="eg-primary-btn" onClick={startCameraTest}>
                      Bật Camera thử nghiệm
                    </button>
                  ) : (
                    <button type="button" className="eg-btn-cancel" onClick={stopCameraTest}>
                      Tắt Camera
                    </button>
                  )}
                </div>
              </div>

              {/* Box 1b: Bảng thông báo */}
              <div className="eg-panel eg-notice-board">
                <div className="eg-notice-header">
                  <h2 className="eg-dashboard-section-title" style={{ marginBottom: 0 }}>
                    Bảng thông báo
                  </h2>
                  <span className="eg-notice-pill">Cập nhật mới</span>
                </div>

                {/* Trạng thái ảnh hồ sơ khuôn mặt */}
                <div className={`eg-profile-face-card ${profileImageUrl ? 'is-verified' : 'is-missing'}`}>
                  {profileImageUrl ? (
                    <img
                      src={profileImageUrl}
                      alt="Ảnh hồ sơ khuôn mặt"
                      className="eg-profile-face-thumb"
                    />
                  ) : (
                    <div className="eg-profile-face-placeholder">
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    </div>
                  )}
                  <div className="eg-profile-face-info">
                    <div className="eg-profile-face-title">
                      <span>Ảnh hồ sơ khuôn mặt</span>
                      {profileImageUrl ? (
                        <span className="eg-face-status-badge ok">Đã xác thực</span>
                      ) : (
                        <span className="eg-face-status-badge warn">Chưa cập nhật</span>
                      )}
                    </div>
                    <p className="eg-profile-face-desc">
                      {profileImageUrl
                        ? 'Ảnh hồ sơ đã được khóa sau lần đăng nhập đầu tiên. Chỉ Giảng viên mới có quyền thay đổi.'
                        : 'Bạn cần cập nhật ảnh hồ sơ khuôn mặt lần đầu để tham gia thi trực tuyến.'}
                    </p>
                  </div>
                  {!profileImageUrl && profileChecked && (
                    <button
                      type="button"
                      className="eg-primary-btn eg-face-enroll-trigger"
                      onClick={() => setShowFaceEnrollModal(true)}
                    >
                      Cập nhật ngay
                    </button>
                  )}
                </div>

                <ul className="eg-notice-list">
                  <li className="eg-notice-item info">
                    <span className="eg-notice-dot" />
                    <div>
                      <strong>Quy định ảnh hồ sơ khuôn mặt:</strong>
                      <p>Mỗi tài khoản sinh viên chỉ cập nhật ảnh khuôn mặt 1 lần duy nhất khi đăng nhập lần đầu. Nếu cần thay đổi ảnh hồ sơ, vui lòng liên hệ Giảng viên.</p>
                    </div>
                  </li>
                  <li className="eg-notice-item">
                    <span className="eg-notice-dot" />
                    <div>
                      <strong>Tình hình ca thi hiện tại:</strong>
                      <p>
                        {openSessions.length > 0
                          ? `Hiện đang có ${openSessions.length} ca thi mở. Hãy kiểm tra Camera phía trên trước khi vào phòng thi.`
                          : 'Hiện chưa có ca thi nào đang mở. Vui lòng theo dõi mục Lịch thi sắp tới để không bỏ lỡ giờ thi.'}
                      </p>
                    </div>
                  </li>
                  <li className="eg-notice-item">
                    <span className="eg-notice-dot" />
                    <div>
                      <strong>Lưu ý trước giờ thi:</strong>
                      <p>Đảm bảo khu vực thi đủ ánh sáng, khuôn mặt nhìn rõ chính diện và không có người khác xuất hiện trong khung hình.</p>
                    </div>
                  </li>
                </ul>
              </div>
            </div>

            {/* Box 2: Hướng dẫn quy chế phòng thi an toàn */}
            <div className="eg-panel">
              <h2 className="eg-dashboard-section-title">Quy chế phòng thi chống gian lận (ExamGuard AI)</h2>
              <ul className="eg-rules-checklist">
                <li>
                  <div className="eg-rule-icon ok">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <div>
                    <strong>Luôn giữ khuôn mặt trong khung hình camera:</strong>
                    <p>Hệ thống AI sẽ quét so khớp khuôn mặt định kỳ. Tránh cúi đầu quá thấp hoặc che mặt.</p>
                  </div>
                </li>
                <li>
                  <div className="eg-rule-icon ok">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <div>
                    <strong>Không có người thứ hai trong phòng:</strong>
                    <p>Cảnh báo vi phạm `MULTIPLE_FACES` sẽ được gửi ngay đến giám thị nếu phát hiện thêm người.</p>
                  </div>
                </li>
                <li>
                  <div className="eg-rule-icon ok">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <div>
                    <strong>Không chuyển tab hoặc thu nhỏ trình duyệt:</strong>
                    <p>Hệ thống đánh dấu trạng thái không có mặt tại phòng thi và đếm chính xác số lần chuyển tab hoặc thu nhỏ cửa sổ (`TAB_SWITCH`).</p>
                  </div>
                </li>
                <li>
                  <div className="eg-rule-icon ok">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <div>
                    <strong>Khóa toàn màn hình, chống sao chép &amp; cấm điện thoại:</strong>
                    <p>Trình duyệt khóa toàn màn hình, vô hiệu hóa copy/paste/chuột phải và AI tự động phát hiện điện thoại, khuôn mặt lạ kèm chụp ảnh bằng chứng.</p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}
      </main>

      {/* MODAL ĐỔI MẬT KHẨU */}
      <ChangePasswordModal
        isOpen={showChangePassword}
        onClose={() => setShowChangePassword(false)}
        token={studentInfo.token}
        userType="STUDENT"
        userInfo={{
          username: studentInfo.username,
          full_name: studentInfo.full_name,
          role_name: studentInfo.role_name
        }}
      />

      {/* MODAL CHI TIẾT BÀI THI & VI PHẠM */}
      <AttemptDetailModal
        isOpen={Boolean(selectedAttemptId)}
        onClose={() => setSelectedAttemptId(null)}
        attemptId={selectedAttemptId}
        token={studentInfo.token}
      />

      {/* MODAL BẮT BUỘC CẬP NHẬT ẢNH HỒ SƠ KHUÔN MẶT LẦN ĐẦU */}
      {showFaceEnrollModal && !profileImageUrl && (
        <div className="eg-face-enroll-overlay" role="dialog" aria-modal="true" aria-labelledby="eg-face-enroll-title">
          <div className="eg-face-enroll-modal">
            <div className="eg-face-enroll-header">
              <div>
                <span className="eg-face-enroll-badge">Đăng nhập lần đầu · Bắt buộc</span>
                <h2 id="eg-face-enroll-title">Cập nhật ảnh hồ sơ khuôn mặt</h2>
                <p>
                  Xin chào <strong>{studentInfo.full_name}</strong> ({studentInfo.username}). Vui lòng chụp hoặc tải lên ảnh chân dung rõ mặt để hoàn tất hồ sơ định danh.
                </p>
              </div>
            </div>

            <div className="eg-face-enroll-notice">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>
                Ảnh hồ sơ khuôn mặt chỉ được cập nhật <strong>1 lần duy nhất</strong> bởi sinh viên. Sau khi lưu, chỉ <strong>Giảng viên</strong> mới có quyền thay đổi.
              </span>
            </div>

            <div className="eg-face-enroll-stage">
              {!enrollCapturedImage ? (
                <>
                  <video
                    ref={enrollVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`eg-face-enroll-video ${enrollCameraActive ? 'is-active' : ''}`}
                  />
                  {enrollCameraActive && <div className="eg-face-enroll-oval" aria-hidden="true" />}
                  {!enrollCameraActive && (
                    <div className="eg-device-placeholder">
                      <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="1.5">
                        <path d="M23 7l-7 5 7 5V7z" />
                        <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                      </svg>
                      <span>Đang khởi động Camera hoặc chưa cấp quyền Camera.</span>
                    </div>
                  )}
                </>
              ) : (
                <img
                  src={enrollCapturedImage}
                  alt="Ảnh hồ sơ vừa chụp"
                  className="eg-face-enroll-preview"
                />
              )}
            </div>

            {enrollError && (
              <div className="eg-modal-alert-error" style={{ marginTop: '10px' }}>
                {enrollError}
              </div>
            )}

            <input
              ref={enrollFileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleEnrollFileUpload}
            />

            <div className="eg-face-enroll-actions">
              {!enrollCapturedImage ? (
                <>
                  {enrollCameraActive ? (
                    <button
                      type="button"
                      className="eg-primary-btn"
                      onClick={handleCaptureEnrollPhoto}
                      disabled={enrollAnalyzing}
                    >
                      {enrollAnalyzing ? 'Đang phân tích khuôn mặt...' : 'Chụp ảnh hồ sơ'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="eg-primary-btn"
                      onClick={startEnrollCamera}
                    >
                      Bật lại Camera
                    </button>
                  )}
                  <button
                    type="button"
                    className="eg-btn-cancel"
                    onClick={() => enrollFileInputRef.current?.click()}
                  >
                    Tải ảnh từ máy
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="eg-btn-cancel"
                    onClick={handleRetakeEnrollPhoto}
                    disabled={enrollSaving}
                  >
                    Chụp / Chọn lại
                  </button>
                  <button
                    type="button"
                    className="eg-primary-btn"
                    onClick={handleSaveEnrollPhoto}
                    disabled={enrollSaving}
                  >
                    {enrollSaving ? 'Đang lưu hồ sơ...' : 'Xác nhận lưu ảnh hồ sơ'}
                  </button>
                </>
              )}
            </div>

            <div className="eg-face-enroll-footer">
              <button
                type="button"
                className="eg-face-enroll-logout-link"
                onClick={() => {
                  stopEnrollCamera();
                  onLogout?.();
                }}
              >
                Đăng xuất tài khoản
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
