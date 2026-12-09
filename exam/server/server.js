const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const { Server } = require('socket.io');
require('dotenv').config();

const authRoutes = require('./routes/auth.routes');
const examRoutes = require('./routes/exam.routes');
const proctoringRoutes = require('./routes/proctoring.routes');
const teacherRoutes = require('./routes/teacher.routes');
const setupProctoringSocket = require('./sockets/proctoring.socket');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.set('io', io);
setupProctoringSocket(io);

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', service: 'ExamGuard Node.js Backend' });
});

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';

app.get('/api/ai/health', async (req, res) => {
  try {
    const r = await fetch(`${AI_SERVICE_URL}/health`, { signal: AbortSignal.timeout(1200) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    return res.json(data);
  } catch (err) {
    return res.status(503).json({ ok: false, engine: 'OFFLINE', message: err.message });
  }
});

// Proxy nhị phân siêu nhanh cho YOLO26 Python (không tốn chi phí base64/JSON)
app.post(
  '/api/ai/detect-phone-bin',
  express.raw({ type: ['image/jpeg', 'application/octet-stream'], limit: '2mb' }),
  async (req, res) => {
    try {
      const bodyBuf = req.body;
      if (!Buffer.isBuffer(bodyBuf) || bodyBuf.length === 0) {
        return res.status(400).json({ ok: false, message: 'Thiếu dữ liệu ảnh nhị phân.' });
      }
      const qs = new URLSearchParams();
      if (req.query?.w) qs.set('w', String(req.query.w));
      if (req.query?.h) qs.set('h', String(req.query.h));
      const targetUrl = `${AI_SERVICE_URL}/detect-phone-bin${qs.toString() ? `?${qs.toString()}` : ''}`;

      const aiResponse = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: bodyBuf,
        signal: AbortSignal.timeout(1500)
      });
      if (!aiResponse.ok) {
        throw new Error(`AI Service HTTP ${aiResponse.status}`);
      }
      const data = await aiResponse.json();
      return res.json(data);
    } catch (err) {
      return res.status(503).json({
        ok: false,
        fallback: true,
        engine: 'OFFLINE',
        message: 'YOLO26 Python service offline',
        error: err.message
      });
    }
  }
);

// Proxy phát hiện điện thoại ưu tiên YOLO26 Python (JSON tương thích ngược)
app.post('/api/ai/detect-phone', async (req, res) => {
  try {
    const { image, origWidth, origHeight } = req.body || {};
    if (!image) {
      return res.status(400).json({ ok: false, message: 'Thiếu dữ liệu ảnh.' });
    }
    const aiResponse = await fetch(`${AI_SERVICE_URL}/detect-phone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image, origWidth, origHeight }),
      signal: AbortSignal.timeout(1800)
    });
    if (!aiResponse.ok) {
      throw new Error(`AI Service HTTP ${aiResponse.status}`);
    }
    const data = await aiResponse.json();
    return res.json(data);
  } catch (err) {
    return res.status(503).json({
      ok: false,
      fallback: true,
      engine: 'OFFLINE',
      message: 'YOLOv8 Python service offline',
      error: err.message
    });
  }
});

// Proxy endpoint phân tích hình ảnh giám sát phòng thi bằng YOLOv8 AI Service
app.post('/api/ai/analyze-frame', async (req, res) => {
  try {
    const { image } = req.body;
    if (!image) {
      return res.status(400).json({ status: 'ERROR', message: 'Thiếu hình ảnh' });
    }
    const aiResponse = await fetch(`${AI_SERVICE_URL}/detect-phone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image }),
      signal: AbortSignal.timeout(2500)
    });
    if (!aiResponse.ok) {
      throw new Error(`AI Service HTTP ${aiResponse.status}`);
    }
    const data = await aiResponse.json();
    return res.json(data);
  } catch (err) {
    return res.json({
      status: 'FALLBACK',
      message: 'YOLOv8 Service offline, sử dụng Vision fallback',
      error: err.message
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/exam', examRoutes);
app.use('/api/proctoring', proctoringRoutes);
app.use('/api/teacher', teacherRoutes);

// Bắt và xử lý lỗi kết nối / hủy request (request aborted) an toàn
app.use((err, req, res, next) => {
  if (err && (err.type === 'request.aborted' || err.code === 'ECONNABORTED' || err.message?.includes('aborted'))) {
    return;
  }
  console.error('[Backend Error]', err.message || err);
  if (!res.headersSent) {
    res.status(err.status || 500).json({ error: err.message || 'Lỗi xử lý yêu cầu' });
  }
});

process.on('uncaughtException', (err) => {
  if (err && (err.code === 'ECONNRESET' || err.code === 'ECONNABORTED' || err.message?.includes('aborted'))) {
    return;
  }
  console.error('[Backend Uncaught Exception]', err.message || err);
});

const fs = require('fs');
const clientDistPath = path.join(__dirname, '../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

const os = require('os');

const PORT = process.env.PORT || 5000;
server.listen(PORT, '0.0.0.0', () => {
  const nets = os.networkInterfaces();
  const lanIps = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        lanIps.push(net.address);
      }
    }
  }

  console.log(`[ExamGuard Backend] Server đang lắng nghe trên cổng ${PORT}:`);
  console.log(`  - Local:   http://localhost:${PORT}`);
  lanIps.forEach(ip => {
    console.log(`  - Mạng LAN: http://${ip}:${PORT}`);
  });
});
