import { useEffect, useRef, useState, useCallback } from 'react';

function getFullscreenElement() {
  if (typeof document === 'undefined') return null;
  return (
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement ||
    null
  );
}

/**
 * Hook khóa trình duyệt và giám sát hành vi gian lận trong phòng thi:
 * - Khóa toàn màn hình (Fullscreen) bắt buộc cho đến khi nộp bài
 * - Chặn thoát tab (beforeunload), chặn Copy / Cut / Paste / chọn văn bản / chuột phải / DevTools
 * - Cảnh báo tức thì khi chuyển tab (visibilitychange) hoặc có ứng dụng thứ 3 đè lên màn hình (window.blur + focus watchdog)
 */
export function useAntiCheat({ enabled, onViolation, onSecurityAlert }) {
  const lastAlertTimeRef = useRef({});
  const hasEnteredFullscreenOnceRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(getFullscreenElement()));

  const enterFullscreen = useCallback(async () => {
    const el = document.documentElement;
    if (!el) return false;
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else if (el.mozRequestFullScreen) {
        await el.mozRequestFullScreen();
      } else if (el.msRequestFullscreen) {
        await el.msRequestFullscreen();
      }
      hasEnteredFullscreenOnceRef.current = true;
      setIsFullscreen(true);
      return true;
    } catch {
      setIsFullscreen(Boolean(getFullscreenElement()));
      return false;
    }
  }, []);

  const exitFullscreenSafe = useCallback(async () => {
    if (!getFullscreenElement()) return;
    try {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        await document.webkitExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        await document.mozCancelFullScreen();
      } else if (document.msExitFullscreen) {
        await document.msExitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      // Khi hoàn thành / nộp bài thi -> tự động thoát toàn màn hình
      exitFullscreenSafe();
      return;
    }

    const triggerViolationWithThrottle = (type, message, cooldownMs = 2500, showOverlay = false) => {
      const now = Date.now();
      const last = lastAlertTimeRef.current[type] || 0;
      if (now - last > cooldownMs) {
        lastAlertTimeRef.current[type] = now;
        if (onViolation) onViolation(type, message);
        if (showOverlay && onSecurityAlert) {
          onSecurityAlert({ type, message, time: new Date().toLocaleTimeString('vi-VN') });
        }
      }
    };

    // 1. Tự động bật toàn màn hình khi vào phòng thi
    if (!getFullscreenElement()) {
      enterFullscreen();
    } else {
      hasEnteredFullscreenOnceRef.current = true;
      setIsFullscreen(true);
    }

    const handleFullscreenChange = () => {
      const active = Boolean(getFullscreenElement());
      setIsFullscreen(active);
      if (active) {
        hasEnteredFullscreenOnceRef.current = true;
      } else if (hasEnteredFullscreenOnceRef.current) {
        triggerViolationWithThrottle(
          'FULLSCREEN_EXIT',
          'Cảnh báo vi phạm: Thí sinh đã thoát chế độ Toàn màn hình trước khi hoàn thành bài thi!',
          2000,
          true
        );
      }
    };

    // 2. Phát hiện chuyển tab trình duyệt
    const handleVisibilityChange = () => {
      if (document.hidden) {
        triggerViolationWithThrottle(
          'TAB_SWITCH',
          'Cảnh báo vi phạm: Phát hiện thí sinh chuyển sang tab khác hoặc thu nhỏ trình duyệt trong lúc làm bài!',
          2000,
          true
        );
      }
    };

    // 3. Phát hiện ứng dụng thứ 3 đè lên màn hình / mất tiêu điểm cửa sổ (Zalo, Alt+Tab, ChatGPT, Snipping Tool...)
    const handleWindowBlur = () => {
      triggerViolationWithThrottle(
        'WINDOW_BLUR',
        'Cảnh báo vi phạm: Phát hiện ứng dụng thứ 3 đè lên màn hình hoặc cửa sổ phòng thi bị mất tiêu điểm!',
        2500,
        true
      );
    };

    // Watchdog kiểm tra liên tục xem cửa sổ phòng thi có bị ứng dụng thứ 3 che mất focus hay không
    let lostFocusReported = false;
    const focusWatchdog = setInterval(() => {
      if (document.hidden) return;
      if (!document.hasFocus()) {
        if (!lostFocusReported) {
          lostFocusReported = true;
          triggerViolationWithThrottle(
            'WINDOW_BLUR',
            'Cảnh báo vi phạm: Phát hiện ứng dụng thứ 3 đang đè lên màn hình thi (mất tiêu điểm cửa sổ)!',
            3500,
            true
          );
        }
      } else {
        lostFocusReported = false;
      }
    }, 1000);

    // 4. Chặn thoát / đóng / tải lại tab trước khi hoàn thành bài thi
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = 'Bạn đang trong thời gian làm bài thi. Không được phép thoát tab trước khi nộp bài!';
      return e.returnValue;
    };

    // 5. Khóa im lặng Copy / Cut / Paste / Chuột phải / Kéo chọn chữ (KHÔNG gửi cảnh báo vi phạm)
    const handleCopy = (e) => {
      e.preventDefault();
    };

    const handlePaste = (e) => {
      e.preventDefault();
    };

    const handleCut = (e) => {
      e.preventDefault();
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
    };

    const handleDragStart = (e) => {
      e.preventDefault();
    };

    const handleKeyDown = (e) => {
      const key = e.key ? e.key.toUpperCase() : '';
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      // Khóa im lặng Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+A, Ctrl+U, Ctrl+S, Ctrl+P, F12, DevTools (không cảnh báo)
      if (
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && ['I', 'J', 'C', 'K'].includes(key)) ||
        (ctrlOrMeta && ['C', 'V', 'X', 'A', 'U', 'S', 'P', 'R', 'W', 'T', 'N'].includes(key)) ||
        e.key === 'F5' ||
        e.key === 'PrintScreen'
      ) {
        e.preventDefault();
      } else if (e.altKey && key === 'TAB') {
        e.preventDefault();
        triggerViolationWithThrottle(
          'TAB_SWITCH',
          'Cảnh báo vi phạm: Phát hiện thí sinh cố chuyển cửa sổ / thoát tab làm bài!',
          2500,
          true
        );
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('cut', handleCut);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearInterval(focusWatchdog);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('cut', handleCut);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, onViolation, onSecurityAlert, enterFullscreen, exitFullscreenSafe]);

  return {
    isFullscreen,
    enterFullscreen,
    exitFullscreen: exitFullscreenSafe
  };
}
