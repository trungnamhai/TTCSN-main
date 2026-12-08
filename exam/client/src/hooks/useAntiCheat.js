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
 * - Khóa toàn màn hình (Fullscreen) bắt buộc cho đến khi nộp bài (ấn ESC / thoát F11 KHÔNG tính là thoát tab)
 * - Chặn thoát tab (beforeunload), chặn Copy / Cut / Paste / chọn văn bản / chuột phải / DevTools
 * - Chỉ tính & đếm số lần thoát tab khi thí sinh chuyển hẳn sang tab khác hoặc thu nhỏ cửa sổ trình duyệt (document.hidden === true)
 * - Đồng bộ trạng thái "đang không có mặt tại phòng thi" theo thời gian thực qua onTabPresenceChange
 */
export function useAntiCheat({ enabled, onViolation, onSecurityAlert, onTabPresenceChange }) {
  const isAwayRef = useRef(false);
  const tabSwitchCountRef = useRef(0);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(getFullscreenElement()));
  const [isTabAway, setIsTabAway] = useState(false);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);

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
      // Khi hoàn thành / nộp bài thi -> tự động thoát toàn màn hình & đặt lại trạng thái vắng mặt
      if (isAwayRef.current) {
        isAwayRef.current = false;
        setIsTabAway(false);
        onTabPresenceChange?.({ isAway: false, tabSwitchCount: tabSwitchCountRef.current });
      }
      exitFullscreenSafe();
      return;
    }

    // 1. Tự động bật toàn màn hình khi vào phòng thi
    if (!getFullscreenElement()) {
      enterFullscreen();
    } else {
      setIsFullscreen(true);
    }

    // Chỉ cập nhật trạng thái fullscreen để hiển thị lại lớp yêu cầu toàn màn hình;
    // KHÔNG tính ấn ESC / thoát F11 là lỗi thoát tab
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(getFullscreenElement()));
    };

    // 2. CHỈ tính thoát tab khi chuyển hẳn sang tab khác hoặc thu nhỏ trình duyệt (document.hidden === true)
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (!isAwayRef.current) {
          isAwayRef.current = true;
          tabSwitchCountRef.current += 1;
          const nextCount = tabSwitchCountRef.current;
          setIsTabAway(true);
          setTabSwitchCount(nextCount);

          onTabPresenceChange?.({ isAway: true, tabSwitchCount: nextCount });

          const msg = `Phát hiện thí sinh chuyển sang tab khác hoặc thu nhỏ trình duyệt (Lần thứ ${nextCount})!`;
          if (onViolation) onViolation('TAB_SWITCH', msg);
          if (onSecurityAlert) {
            onSecurityAlert({
              type: 'TAB_SWITCH',
              message: msg,
              time: new Date().toLocaleTimeString('vi-VN')
            });
          }
        }
      } else if (isAwayRef.current) {
        isAwayRef.current = false;
        setIsTabAway(false);
        onTabPresenceChange?.({ isAway: false, tabSwitchCount: tabSwitchCountRef.current });
      }
    };

    // 3. Chặn thoát / đóng / tải lại tab trước khi hoàn thành bài thi
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = 'Bạn đang trong thời gian làm bài thi. Không được phép thoát tab trước khi nộp bài!';
      return e.returnValue;
    };

    // 4. Khóa im lặng Copy / Cut / Paste / Chuột phải / Kéo chọn chữ (KHÔNG gửi cảnh báo vi phạm)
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
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('cut', handleCut);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('cut', handleCut);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, onViolation, onSecurityAlert, onTabPresenceChange, enterFullscreen, exitFullscreenSafe]);

  return {
    isFullscreen,
    isTabAway,
    tabSwitchCount,
    enterFullscreen,
    exitFullscreen: exitFullscreenSafe
  };
}
