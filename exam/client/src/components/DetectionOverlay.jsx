import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';

const PALETTE = {
  ok: {
    stroke: '#22c55e',
    fill: 'rgba(34, 197, 94, 0.08)',
    badge: '#16a34a'
  },
  warn: {
    stroke: '#f59e0b',
    fill: 'rgba(245, 158, 11, 0.13)',
    badge: '#d97706'
  },
  danger: {
    stroke: '#ef4444',
    fill: 'rgba(239, 68, 68, 0.15)',
    badge: '#dc2626'
  }
};

function computeImageRect(containerW, containerH, frameW, frameH, objectFit) {
  const safeCW = Math.max(1, containerW);
  const safeCH = Math.max(1, containerH);
  const safeFW = Math.max(1, frameW || 640);
  const safeFH = Math.max(1, frameH || 480);

  const imgRatio = safeFW / safeFH;
  const boxRatio = safeCW / safeCH;

  let renderedW = safeCW;
  let renderedH = safeCH;

  if (objectFit === 'contain') {
    if (imgRatio > boxRatio) {
      renderedW = safeCW;
      renderedH = safeCW / imgRatio;
    } else {
      renderedH = safeCH;
      renderedW = safeCH * imgRatio;
    }
  } else {
    if (imgRatio > boxRatio) {
      renderedH = safeCH;
      renderedW = safeCH * imgRatio;
    } else {
      renderedW = safeCW;
      renderedH = safeCW / imgRatio;
    }
  }

  return {
    offsetX: (safeCW - renderedW) / 2,
    offsetY: (safeCH - renderedH) / 2,
    renderedW,
    renderedH
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawDetectionBox(ctx, box, canvasW, canvasH, compact) {
  const palette = PALETTE[box.status] || PALETTE.ok;
  const { x, y, w, h, kind, label } = box;
  if (w < 6 || h < 6) return;
  const opacity = typeof box.opacity === 'number' ? Math.max(0, Math.min(1, box.opacity)) : 1;
  if (opacity <= 0.01) return;

  const isObject = kind === 'phone' || kind === 'object';
  const lineWidth = compact ? (isObject ? 2.4 : 2.2) : (isObject ? 3.2 : 2.8);
  const cornerLen = Math.max(
    compact ? 10 : 14,
    Math.min(compact ? 20 : 28, Math.min(w, h) * 0.24)
  );

  ctx.save();
  ctx.globalAlpha = opacity;

  ctx.fillStyle = palette.fill;
  ctx.fillRect(x, y, w, h);

  if (isObject) {
    ctx.strokeStyle = palette.stroke;
    ctx.globalAlpha = 0.55 * opacity;
    ctx.lineWidth = compact ? 1.25 : 1.6;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.globalAlpha = opacity;
  }

  ctx.strokeStyle = palette.stroke;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y + cornerLen);
  ctx.lineTo(x, y);
  ctx.lineTo(x + cornerLen, y);
  ctx.moveTo(x + w - cornerLen, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + cornerLen);
  ctx.moveTo(x + w, y + h - cornerLen);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - cornerLen, y + h);
  ctx.moveTo(x + cornerLen, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - cornerLen);
  ctx.stroke();

  if (label) {
    const fontSize = compact ? 10.5 : 12.5;
    const padX = compact ? 6 : 8;
    const tagH = compact ? 18 : 22;
    ctx.font = `600 ${fontSize}px "Be Vietnam Pro", Inter, system-ui, sans-serif`;
    const textW = ctx.measureText(label).width;
    const tagW = Math.min(canvasW - 8, textW + padX * 2);

    const tagX = Math.max(4, Math.min(canvasW - tagW - 4, x));
    const preferredTop = y - tagH - 4;
    const minTop = compact ? 26 : 34;
    const tagY =
      preferredTop >= minTop
        ? preferredTop
        : Math.min(canvasH - tagH - (compact ? 26 : 8), Math.max(minTop, y + 4));

    ctx.fillStyle = palette.badge;
    drawRoundedRect(ctx, tagX, tagY, tagW, tagH, 4);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tagX + padX, tagY + tagH / 2 + 0.5, tagW - padX * 2);
  }

  ctx.restore();
}

/**
 * Lớp phủ Canvas vẽ khung khoanh nhận diện khuôn mặt & vật thể (điện thoại, tài liệu...)
 * Hỗ trợ cập nhật trực tiếp qua ref.updateDetections(...) mà không cần React re-render,
 * giúp đồng bộ tuyệt đối với luồng video 18-20 FPS trên màn hình Giảng viên.
 */
const EMPTY_DETECTIONS = [];

const DetectionOverlay = forwardRef(function DetectionOverlay(
  {
    detections = EMPTY_DETECTIONS,
    frameWidth = 640,
    frameHeight = 480,
    objectFit = 'cover',
    compact = true,
    mirrored = false,
    enabled = true
  },
  ref
) {
  const canvasRef = useRef(null);
  // Mỗi box: vị trí hiển thị (x,y,w,h) + mục tiêu (tx,ty,tw,th) + vận tốc (vx,vy) + độ mờ (opacity)
  const tracksRef = useRef([]);
  const rafRef = useRef(null);
  const lastTickRef = useRef(0);
  const sizeRef = useRef({ w: 0, h: 0 });
  const cfgRef = useRef({
    frameWidth,
    frameHeight,
    objectFit,
    compact,
    mirrored,
    enabled
  });

  cfgRef.current.objectFit = objectFit;
  cfgRef.current.compact = compact;
  cfgRef.current.mirrored = mirrored;
  cfgRef.current.enabled = enabled;

  const renderOnce = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w: cw, h: ch } = sizeRef.current;
    if (cw <= 0 || ch <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cfg = cfgRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    if (cfg.enabled && tracksRef.current.length > 0) {
      const { offsetX, offsetY, renderedW, renderedH } = computeImageRect(
        cw,
        ch,
        cfg.frameWidth,
        cfg.frameHeight,
        cfg.objectFit
      );

      tracksRef.current.forEach((b) => {
        const normX = cfg.mirrored ? Math.max(0, 1 - b.x - b.w) : b.x;
        drawDetectionBox(
          ctx,
          {
            ...b,
            x: offsetX + normX * renderedW,
            y: offsetY + b.y * renderedH,
            w: b.w * renderedW,
            h: b.h * renderedH
          },
          cw,
          ch,
          cfg.compact
        );
      });
    }
    ctx.restore();
  }, []);

  // Vòng lặp 60fps: nội suy theo thời gian thực (độc lập tần số màn hình) + dự đoán chuyển động
  // giữa 2 lần AI cập nhật, tự dừng khi mọi khung đã đứng yên để không tốn CPU
  const tick = useCallback(
    (ts) => {
      rafRef.current = null;
      const now = typeof ts === 'number' ? ts : performance.now();
      const dt = Math.min(64, Math.max(1, now - (lastTickRef.current || now - 16)));
      lastTickRef.current = now;

      const kPos = 1 - Math.exp(-dt / 55);
      const kSize = 1 - Math.exp(-dt / 85);
      const PREDICT_WINDOW = 160;
      const MAX_LEAD = 0.05;
      let active = false;

      const next = [];
      for (const b of tracksRef.current) {
        const sinceRaw = Math.max(0, now - b.updatedAt);
        // Dự đoán tăng dần trong 160ms đầu rồi thu về 0 nếu AI chưa gửi khung mới (tránh trôi lệch)
        const since =
          sinceRaw <= PREDICT_WINDOW
            ? sinceRaw
            : Math.max(0, PREDICT_WINDOW - (sinceRaw - PREDICT_WINDOW));
        const leadX = Math.max(-MAX_LEAD, Math.min(MAX_LEAD, b.vx * since * 0.6));
        const leadY = Math.max(-MAX_LEAD, Math.min(MAX_LEAD, b.vy * since * 0.6));
        const goalX = b.alive ? b.tx + leadX : b.tx;
        const goalY = b.alive ? b.ty + leadY : b.ty;

        const nx = b.x + (goalX - b.x) * kPos;
        const ny = b.y + (goalY - b.y) * kPos;
        const nw = b.w + (b.tw - b.w) * kSize;
        const nh = b.h + (b.th - b.h) * kSize;
        const opacity = b.alive
          ? Math.min(1, b.opacity + dt / 120)
          : Math.max(0, b.opacity - dt / 200);

        if (!b.alive && opacity <= 0) continue;

        const delta = Math.max(
          Math.abs(goalX - nx),
          Math.abs(goalY - ny),
          Math.abs(b.tw - nw),
          Math.abs(b.th - nh)
        );
        if (
          delta > 0.0006 ||
          (b.alive && opacity < 1) ||
          !b.alive ||
          (b.alive && sinceRaw < PREDICT_WINDOW * 2 && (b.vx !== 0 || b.vy !== 0))
        ) {
          active = true;
        }
        next.push({ ...b, x: nx, y: ny, w: nw, h: nh, opacity });
      }
      tracksRef.current = next;
      renderOnce();

      if (active && next.length > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        lastTickRef.current = 0;
      }
    },
    [renderOnce]
  );

  const ensureLoop = useCallback(() => {
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(tick);
    }
  }, [tick]);

  const pushDetections = useCallback(
    (nextList, fw, fh) => {
      if (fw) cfgRef.current.frameWidth = fw;
      if (fh) cfgRef.current.frameHeight = fh;

      const now = performance.now();
      const targets = cfgRef.current.enabled && Array.isArray(nextList) ? nextList : [];
      const prev = tracksRef.current;
      const used = new Set();
      const next = [];

      targets.forEach((tb) => {
        const tcx = tb.x + tb.w / 2;
        const tcy = tb.y + tb.h / 2;
        let bestIdx = -1;
        let bestDist = 0.3;
        for (let i = 0; i < prev.length; i++) {
          if (used.has(i) || prev[i].kind !== tb.kind) continue;
          const p = prev[i];
          const dist = Math.hypot(tcx - (p.tx + p.tw / 2), tcy - (p.ty + p.th / 2));
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }

        if (bestIdx >= 0) {
          used.add(bestIdx);
          const p = prev[bestIdx];
          const unchanged =
            p.alive &&
            Math.abs(tb.x - p.tx) < 1e-4 &&
            Math.abs(tb.y - p.ty) < 1e-4 &&
            Math.abs(tb.w - p.tw) < 1e-4 &&
            Math.abs(tb.h - p.th) < 1e-4;
          if (unchanged) {
            // Luồng 60fps của giảng viên gửi lặp lại kết quả AI cũ -> giữ nguyên mốc thời gian & vận tốc
            next.push({ ...p, status: tb.status, label: tb.label });
            return;
          }
          const dtU = Math.min(500, Math.max(16, now - p.updatedAt));
          const rawVx = (tb.x - p.tx) / dtU;
          const rawVy = (tb.y - p.ty) / dtU;
          next.push({
            ...p,
            kind: tb.kind,
            status: tb.status,
            label: tb.label,
            tx: tb.x,
            ty: tb.y,
            tw: tb.w,
            th: tb.h,
            vx: p.alive ? p.vx * 0.45 + rawVx * 0.55 : 0,
            vy: p.alive ? p.vy * 0.45 + rawVy * 0.55 : 0,
            updatedAt: now,
            alive: true
          });
        } else {
          next.push({
            kind: tb.kind,
            status: tb.status,
            label: tb.label,
            x: tb.x,
            y: tb.y,
            w: tb.w,
            h: tb.h,
            tx: tb.x,
            ty: tb.y,
            tw: tb.w,
            th: tb.h,
            vx: 0,
            vy: 0,
            opacity: 0,
            updatedAt: now,
            alive: true
          });
        }
      });

      // Khung không còn được AI trả về -> mờ dần thay vì biến mất đột ngột
      prev.forEach((p, i) => {
        if (!used.has(i) && p.opacity > 0) {
          next.push({ ...p, alive: false, vx: 0, vy: 0 });
        }
      });

      tracksRef.current = next;
      if (next.length === 0) {
        renderOnce();
        return;
      }
      ensureLoop();
    },
    [renderOnce, ensureLoop]
  );

  useImperativeHandle(
    ref,
    () => ({
      updateDetections(nextList, fw, fh) {
        pushDetections(nextList, fw, fh);
      }
    }),
    [pushDetections]
  );

  // Theo dõi kích thước vùng chứa 1 lần duy nhất
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const updateSize = () => {
      const rect = parent.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      sizeRef.current = { w, h };

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    updateSize();
    renderOnce();

    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        updateSize();
        renderOnce();
      });
      ro.observe(parent);
    }

    return () => {
      if (ro) ro.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [renderOnce, enabled]);

  // Đồng bộ khi props thay đổi (lần đầu mount, bật/tắt khung, đổi modal)
  useEffect(() => {
    pushDetections(detections, frameWidth, frameHeight);
  }, [detections, frameWidth, frameHeight, enabled, pushDetections]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 2
      }}
    />
  );
});

export default DetectionOverlay;
