import React, { useEffect, useRef } from 'react';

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
    // 'cover'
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

  const isObject = kind === 'phone' || kind === 'object';
  const lineWidth = compact ? (isObject ? 2.4 : 2.2) : (isObject ? 3.2 : 2.8);
  const cornerLen = Math.max(
    compact ? 10 : 14,
    Math.min(compact ? 20 : 28, Math.min(w, h) * 0.24)
  );

  ctx.save();

  // Lớp phủ nhẹ bên trong khung
  ctx.fillStyle = palette.fill;
  ctx.fillRect(x, y, w, h);

  // Với vật thể (điện thoại, sách/tài liệu): vẽ thêm viền mảnh toàn khung để nổi bật rõ rệt
  if (isObject) {
    ctx.strokeStyle = palette.stroke;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = compact ? 1.25 : 1.6;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Khung góc bo tròn sắc nét kiểu AI Proctoring HUD
  ctx.strokeStyle = palette.stroke;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + cornerLen);
  ctx.lineTo(x, y);
  ctx.lineTo(x + cornerLen, y);
  // Top-right
  ctx.moveTo(x + w - cornerLen, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + cornerLen);
  // Bottom-right
  ctx.moveTo(x + w, y + h - cornerLen);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - cornerLen, y + h);
  // Bottom-left
  ctx.moveTo(x + cornerLen, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - cornerLen);
  ctx.stroke();

  // Nhãn phân loại + độ tin cậy
  if (label) {
    const fontSize = compact ? 10.5 : 12.5;
    const padX = compact ? 6 : 8;
    const tagH = compact ? 18 : 22;
    ctx.font = `600 ${fontSize}px "Be Vietnam Pro", Inter, system-ui, sans-serif`;
    const textW = ctx.measureText(label).width;
    const tagW = Math.min(canvasW - 8, textW + padX * 2);

    const tagX = Math.max(4, Math.min(canvasW - tagW - 4, x));
    // Ưu tiên đặt nhãn phía trên khung; nếu sát mép trên thì đặt ngay phía dưới mép trên bên trong khung
    const preferredTop = y - tagH - 4;
    const minTop = compact ? 26 : 34; // tránh đè lên badge LIVE STREAM góc trên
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
 * chuẩn xác cho cả object-fit: cover (thẻ lưới camera) và object-fit: contain (modal phóng to).
 */
export default function DetectionOverlay({
  detections = [],
  frameWidth = 640,
  frameHeight = 480,
  objectFit = 'cover',
  compact = true,
  mirrored = false,
  enabled = true
}) {
  const canvasRef = useRef(null);
  const currentBoxesRef = useRef([]);
  const targetBoxesRef = useRef([]);
  const rafRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0 });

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

    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        updateSize();
        renderOnce();
      });
      ro.observe(parent);
    }

    const renderOnce = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const { w: cw, h: ch } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      if (enabled && currentBoxesRef.current.length > 0) {
        const { offsetX, offsetY, renderedW, renderedH } = computeImageRect(
          cw,
          ch,
          frameWidth,
          frameHeight,
          objectFit
        );

        currentBoxesRef.current.forEach((b) => {
          const normX = mirrored ? Math.max(0, 1 - b.x - b.w) : b.x;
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
            compact
          );
        });
      }
      ctx.restore();
    };

    const nextTargets = enabled && Array.isArray(detections) ? detections : [];
    targetBoxesRef.current = nextTargets;

    if (nextTargets.length === 0) {
      currentBoxesRef.current = [];
      renderOnce();
      return () => {
        if (ro) ro.disconnect();
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };
    }

    // Nếu số lượng hoặc loại đối tượng thay đổi -> cập nhật ngay, còn cùng cấu trúc -> nội suy mượt
    const prev = currentBoxesRef.current;
    const sameStructure =
      prev.length === nextTargets.length &&
      prev.every((p, idx) => p.kind === nextTargets[idx].kind);

    if (!sameStructure) {
      currentBoxesRef.current = nextTargets.map((b) => ({ ...b }));
      renderOnce();
      return () => {
        if (ro) ro.disconnect();
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };
    }

    // Nội suy mượt tối đa ~12 khung hình rồi tự dừng để tiết kiệm 100% CPU khi đứng yên
    let steps = 0;
    const maxSteps = 12;

    const animate = () => {
      steps += 1;
      const alpha = 0.35;
      let maxDelta = 0;

      currentBoxesRef.current = targetBoxesRef.current.map((tb, idx) => {
        const cb = currentBoxesRef.current[idx] || tb;
        const nx = cb.x + (tb.x - cb.x) * alpha;
        const ny = cb.y + (tb.y - cb.y) * alpha;
        const nw = cb.w + (tb.w - cb.w) * alpha;
        const nh = cb.h + (tb.h - cb.h) * alpha;
        maxDelta = Math.max(
          maxDelta,
          Math.abs(tb.x - nx),
          Math.abs(tb.y - ny),
          Math.abs(tb.w - nw),
          Math.abs(tb.h - nh)
        );
        return { ...tb, x: nx, y: ny, w: nw, h: nh };
      });

      renderOnce();

      if (steps < maxSteps && maxDelta > 0.002) {
        rafRef.current = requestAnimationFrame(animate);
      } else {
        currentBoxesRef.current = targetBoxesRef.current.map((b) => ({ ...b }));
        renderOnce();
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(animate);

    return () => {
      if (ro) ro.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [detections, frameWidth, frameHeight, objectFit, compact, mirrored, enabled]);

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
}
