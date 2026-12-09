const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middlewares/auth.middleware');
const studentPresence = require('../services/student-presence');

module.exports = function setupProctoringSocket(io) {
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Cần đăng nhập để kết nối.'));
    }

    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.role_name) {
        const r = decoded.role_name.toUpperCase();
        if (r === 'GIANGVIEN' || r === 'GIẢNG VIÊN' || r === 'GV' || r === 'ADMIN') {
          decoded.role_name = 'TEACHER';
        } else {
          decoded.role_name = r;
        }
      }
      socket.user = decoded;
      return next();
    } catch (error) {
      return next(new Error('Phiên đăng nhập không hợp lệ.'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    if (user.role_name === 'TEACHER') {
      socket.join('TEACHERS');
    }

    if (user.role_name === 'STUDENT') {
      const becameOnline = studentPresence.addSocket(socket.id, user);
      if (becameOnline) {
        io.to('TEACHERS').emit('teacher:student_presence', {
          username: user.username,
          isOnline: true,
          timestamp: new Date().toISOString()
        });
      }
    }

    socket.on('join_session', ({ sessionCode } = {}) => {
      if (user.role_name !== 'STUDENT') return;
      const room = `SESSION_${sessionCode || 'EXAM88'}`;
      socket.join(room);
      io.to(room).emit('proctoring:participant_joined', {
        socketId: socket.id,
        studentCode: user.username,
        role: user.role_name,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('student:camera_heartbeat', (payload) => {
      if (user.role_name !== 'STUDENT') return;
      io.to('TEACHERS').volatile.emit('proctoring:live_heartbeat', {
        ...payload,
        studentCode: user.username,
        fullName: user.full_name || payload?.fullName || user.username,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('student:camera_stopped', () => {
      if (user.role_name !== 'STUDENT') return;
      io.to('TEACHERS').emit('proctoring:camera_stopped', {
        studentCode: user.username,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('student:tab_presence', (payload = {}) => {
      if (user.role_name !== 'STUDENT') return;
      io.to('TEACHERS').emit('proctoring:tab_presence', {
        ...payload,
        studentCode: user.username,
        fullName: user.full_name || payload?.fullName || user.username,
        isAway: Boolean(payload.isAway),
        tabSwitchCount: Number(payload.tabSwitchCount || 0),
        timestamp: new Date().toISOString()
      });
    });

    socket.on('student:exam_submitted', (payload = {}) => {
      if (user.role_name !== 'STUDENT') return;
      io.to('TEACHERS').emit('teacher:attempt_updated', {
        ...payload,
        studentCode: user.username,
        fullName: user.full_name || payload?.fullName || user.username,
        status: payload.status || 'SUBMITTED',
        timestamp: payload.submitTime || new Date().toISOString()
      });
    });

    socket.on('student:send_support_request', (payload) => {
      if (user.role_name !== 'STUDENT') return;
      io.to('TEACHERS').emit('teacher:new_support_request', {
        ...payload,
        student_code: user.username,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('teacher:reply_support_request', (payload) => {
      if (user.role_name !== 'TEACHER') return;
      io.emit('student:support_decision', {
        ...payload,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('teacher:force_submit_student', (payload) => {
      if (user.role_name !== 'TEACHER') return;
      io.emit('student:force_submitted', {
        ...payload,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('teacher:allow_resume_student', (payload) => {
      if (user.role_name !== 'TEACHER') return;
      io.emit('student:resume_exam_permission', {
        ...payload,
        timestamp: new Date().toISOString()
      });
    });

    socket.on('disconnect', () => {
      const wentOffline = studentPresence.removeSocket(socket.id);
      if (wentOffline) {
        io.to('TEACHERS').emit('teacher:student_presence', {
          username: wentOffline.username,
          isOnline: false,
          timestamp: new Date().toISOString()
        });
        io.to('TEACHERS').emit('proctoring:camera_stopped', {
          studentCode: wentOffline.username,
          timestamp: new Date().toISOString()
        });
      }
    });
  });
};
