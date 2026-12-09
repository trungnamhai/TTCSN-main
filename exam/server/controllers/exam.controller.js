const { pool, fallbackStore } = require('../models/exam.model');

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

exports.startExamAttempt = async (req, res) => {
  const userId = req.user?.id || 1;
  let sessionId = req.body?.sessionId || req.body?.session_id || req.user?.session_id;
  const sessionCode = req.body?.sessionCode || req.body?.session_code;

  try {
    if (!sessionId && sessionCode) {
      const [sesRows] = await pool.query(
        `SELECT id FROM exam_sessions WHERE session_code = ? LIMIT 1`,
        [sessionCode]
      );
      if (sesRows.length > 0) sessionId = sesRows[0].id;
    }
    if (!sessionId) {
      const [activeRows] = await pool.query(
        `SELECT id FROM exam_sessions WHERE is_active = TRUE ORDER BY id ASC LIMIT 1`
      );
      if (activeRows.length > 0) sessionId = activeRows[0].id;
    }
    if (!sessionId) {
      sessionId = 1;
    }

    // 1. Tạo hoặc lấy lượt thi hiện tại trong MySQL
    await pool.query(
      `INSERT INTO exam_attempts (user_id, session_id, status)
       VALUES (?, ?, 'IN_PROGRESS')
       ON DUPLICATE KEY UPDATE status = status`,
      [userId, sessionId]
    );

    const [[attempt]] = await pool.query(
      `SELECT * FROM exam_attempts WHERE user_id = ? AND session_id = ? LIMIT 1`,
      [userId, sessionId]
    );

    try {
      const io = req.app.get('io');
      if (io && attempt) {
        io.to('TEACHERS').emit('teacher:attempt_updated', {
          attemptId: attempt.id,
          studentCode: req.user?.username,
          fullName: req.user?.full_name || req.user?.username,
          sessionCode: sessionCode || null,
          status: attempt.status || 'IN_PROGRESS',
          totalScore: attempt.total_score ?? null,
          timestamp: new Date().toISOString()
        });
      }
    } catch {
      // ignore socket notify error
    }

    // 2. Lấy cấu hình số câu hỏi của đề thi và danh sách câu hỏi/đáp án (luôn đảo thứ tự câu & đáp án)
    const [[examMeta]] = await pool.query(
      `SELECT e.total_questions
       FROM exam_sessions es
       JOIN exams e ON es.exam_id = e.id
       WHERE es.id = ?
       LIMIT 1`,
      [sessionId]
    );
    const configuredLimit = Number(examMeta?.total_questions || 0);

    const [qRows] = await pool.query(
      `SELECT q.id, q.content, q.question_type, q.difficulty_level
       FROM questions q
       JOIN exams e ON e.subject_id = q.subject_id
       JOIN exam_sessions es ON es.exam_id = e.id
       WHERE es.id = ?`,
      [sessionId]
    );

    const shuffledRows = shuffleArray(qRows);
    const selectedRows = configuredLimit > 0 ? shuffledRows.slice(0, configuredLimit) : shuffledRows;

    const questions = [];
    for (const q of selectedRows) {
      const [aRows] = await pool.query(
        `SELECT id, question_id, answer_text FROM answers WHERE question_id = ?`,
        [q.id]
      );
      questions.push({
        ...q,
        answers: shuffleArray(aRows)
      });
    }

    // 3. Lấy các câu trả lời đã lưu trước đó (nếu F5/mất kết nối)
    const [savedRows] = await pool.query(
      `SELECT question_id, selected_answer_id FROM attempt_details WHERE attempt_id = ?`,
      [attempt.id]
    );
    const savedAnswers = {};
    savedRows.forEach(r => {
      savedAnswers[r.question_id] = r.selected_answer_id;
    });

    return res.json({
      attempt,
      questions,
      savedAnswers,
      source: 'MYSQL'
    });
  } catch (err) {
    // Dự phòng In-Memory nếu MySQL chưa khởi chạy
    let attempt = fallbackStore.attempts.find(a => a.user_id === userId && a.session_id === sessionId && a.status === 'IN_PROGRESS');
    if (!attempt) {
      const sessionObj = (fallbackStore.sessions && fallbackStore.sessions.find(s => s.id === sessionId)) || fallbackStore.session;
      attempt = {
        id: fallbackStore.attempts.length + 101,
        user_id: userId,
        session_id: sessionId,
        session_code: sessionObj?.session_code || 'EXAM88',
        exam_title: sessionObj?.title || 'Kiểm tra trắc nghiệm trực tuyến',
        subject_name: sessionObj?.subject_name || 'Khảo thí AI',
        subject_code: sessionObj?.subject_code || 'BS6002',
        start_time: new Date().toISOString(),
        submit_time: null,
        total_score: null,
        total_questions: fallbackStore.questions.length,
        correct_count: null,
        status: 'IN_PROGRESS',
        status_label: 'Đang làm bài',
        passed: false,
        violation_count: 0
      };
      fallbackStore.attempts.unshift(attempt);
    }

    const approvedReq = (fallbackStore.checkinRequests || []).find(
      r => r.student_code === (req.user?.username || 'SV2026001') && r.status === 'APPROVED'
    );
    if (approvedReq?.face_signature) {
      attempt.reference_face_signature = approvedReq.face_signature;
    }

    // Loại bỏ hoàn toàn trường is_correct trước khi gửi cho sinh viên
    const sanitizedQuestions = shuffleArray(fallbackStore.questions).map(q => ({
      id: q.id,
      content: q.content,
      difficulty_level: q.difficulty_level,
      answers: shuffleArray(
        q.answers.map(a => ({
          id: a.id,
          question_id: q.id,
          answer_text: a.answer_text
        }))
      )
    }));

    return res.json({
      attempt,
      questions: sanitizedQuestions,
      savedAnswers: fallbackStore.attemptDetails[attempt.id] || {},
      source: 'FALLBACK_MEMORY'
    });
  }
};

exports.saveAnswer = async (req, res) => {
  const { attemptId, questionId, selectedAnswerId } = req.body;
  const userId = req.user?.id;
  if (!attemptId || !questionId || !selectedAnswerId) {
    return res.status(400).json({ message: 'Thiếu thông tin câu trả lời.' });
  }
  try {
    const [[attempt]] = await pool.query(
      `SELECT id, user_id, status FROM exam_attempts WHERE id = ? LIMIT 1`,
      [attemptId]
    );
    if (!attempt) {
      return res.status(404).json({ message: 'Không tìm thấy lượt thi.' });
    }
    if (req.user?.role_name !== 'TEACHER' && Number(attempt.user_id) !== Number(userId)) {
      return res.status(403).json({ message: 'Không có quyền lưu đáp án cho lượt thi này.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(400).json({ message: 'Bài thi đã kết thúc, không thể thay đổi đáp án.' });
    }

    await pool.query(
      `INSERT INTO attempt_details (attempt_id, question_id, selected_answer_id)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE selected_answer_id = VALUES(selected_answer_id), updated_at = CURRENT_TIMESTAMP`,
      [attemptId, questionId, selectedAnswerId]
    );
    return res.json({ saved: true, updated_at: new Date().toISOString() });
  } catch (err) {
    if (!fallbackStore.attemptDetails[attemptId]) {
      fallbackStore.attemptDetails[attemptId] = {};
    }
    fallbackStore.attemptDetails[attemptId][questionId] = selectedAnswerId;
    return res.json({ saved: true, updated_at: new Date().toISOString(), fallback: true });
  }
};

exports.submitExam = async (req, res) => {
  const { attemptId, answers = {} } = req.body;
  const userId = req.user?.id;

  try {
    const [[attempt]] = await pool.query(
      `SELECT id, user_id, status FROM exam_attempts WHERE id = ? LIMIT 1`,
      [attemptId]
    );
    if (!attempt) {
      return res.status(404).json({ message: 'Không tìm thấy lượt thi.' });
    }
    if (req.user?.role_name !== 'TEACHER' && Number(attempt.user_id) !== Number(userId)) {
      return res.status(403).json({ message: 'Bạn không có quyền nộp lượt thi này.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(400).json({ message: 'Bài thi này đã được nộp trước đó.' });
    }

    // Lưu toàn bộ đáp án lần cuối
    for (const [qId, aId] of Object.entries(answers)) {
      if (!qId || !aId) continue;
      await pool.query(
        `INSERT INTO attempt_details (attempt_id, question_id, selected_answer_id)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE selected_answer_id = VALUES(selected_answer_id)`,
        [attemptId, Number(qId), Number(aId)]
      );
    }

    // Tính điểm trên Backend từ bảng answers trong MySQL (đảm bảo đáp án thuộc đúng câu hỏi)
    const [correctRows] = await pool.query(
      `SELECT ad.question_id, ad.selected_answer_id, a.is_correct
       FROM attempt_details ad
       LEFT JOIN answers a ON ad.selected_answer_id = a.id AND a.question_id = ad.question_id
       WHERE ad.attempt_id = ?`,
      [attemptId]
    );

    const [metaRows] = await pool.query(
      `SELECT e.total_questions, e.passing_score,
              (SELECT COUNT(*) FROM questions q WHERE q.subject_id = e.subject_id) AS actual_count
       FROM exam_attempts ea
       JOIN exam_sessions es ON ea.session_id = es.id
       JOIN exams e ON es.exam_id = e.id
       WHERE ea.id = ?
       LIMIT 1`,
      [attemptId]
    );

    const actualCount = Number(metaRows?.[0]?.actual_count || 0);
    const configuredTotal = Number(metaRows?.[0]?.total_questions || 0);
    const dbTotal = actualCount > 0 && configuredTotal > 0
      ? Math.min(actualCount, configuredTotal)
      : (configuredTotal || actualCount);
    const passingScore = Number(metaRows?.[0]?.passing_score ?? 5.0);
    const totalQuestions = Math.max(1, Number(dbTotal || fallbackStore.questions.length || 1));
    const correctCount = correctRows.filter(r => r.is_correct === 1 || r.is_correct === true).length;
    const score = Math.min(10, Number(((correctCount / totalQuestions) * 10).toFixed(2)));

    await pool.query(
      `UPDATE exam_attempts
       SET submit_time = CURRENT_TIMESTAMP, total_score = ?, status = 'SUBMITTED'
       WHERE id = ?`,
      [score, attemptId]
    );

    try {
      const io = req.app.get('io');
      if (io) {
        const [[sesRow]] = await pool.query(
          `SELECT es.session_code, u.username AS student_code, u.full_name
           FROM exam_attempts ea
           JOIN exam_sessions es ON ea.session_id = es.id
           JOIN users u ON ea.user_id = u.id
           WHERE ea.id = ? LIMIT 1`,
          [attemptId]
        );
        io.to('TEACHERS').emit('teacher:attempt_updated', {
          attemptId,
          studentCode: sesRow?.student_code || req.user?.username,
          fullName: sesRow?.full_name || req.user?.full_name || req.user?.username,
          sessionCode: sesRow?.session_code || null,
          status: 'SUBMITTED',
          totalScore: score,
          timestamp: new Date().toISOString()
        });
      }
    } catch {
      // ignore socket notify error
    }

    return res.json({
      message: 'Nộp bài thành công! Điểm số đã được chấm tại Backend.',
      attemptId,
      correctCount,
      totalQuestions,
      totalScore: score,
      passed: score >= passingScore,
      submitTime: new Date().toISOString()
    });
  } catch (err) {
    // Tính điểm trên Backend bằng fallbackStore
    let correctCount = 0;
    const totalQuestions = fallbackStore.questions.length;

    fallbackStore.questions.forEach(q => {
      const chosenId = Number(answers[q.id]);
      const correctAns = q.answers.find(a => a.is_correct);
      if (correctAns && chosenId === correctAns.id) {
        correctCount += 1;
      }
    });

    const score = Number(((correctCount / totalQuestions) * 10).toFixed(2));
    const attempt = fallbackStore.attempts.find(a => a.id === Number(attemptId));
    if (attempt) {
      attempt.submit_time = new Date().toISOString();
      attempt.total_score = score;
      attempt.total_questions = totalQuestions;
      attempt.correct_count = correctCount;
      attempt.status = 'SUBMITTED';
      attempt.status_label = 'Đã nộp bài';
      attempt.passed = score >= 5.0;
    }

    try {
      const io = req.app.get('io');
      if (io) {
        io.to('TEACHERS').emit('teacher:attempt_updated', {
          attemptId: attempt?.id || attemptId,
          studentCode: req.user?.username || attempt?.student_code,
          fullName: req.user?.full_name || attempt?.full_name || req.user?.username,
          sessionCode: attempt?.session_code || fallbackStore.session?.session_code || null,
          status: 'SUBMITTED',
          totalScore: score,
          timestamp: new Date().toISOString()
        });
      }
    } catch {
      // ignore socket notify error
    }

    return res.json({
      message: 'Nộp bài thành công! Điểm số đã được chấm tại Backend.',
      attemptId,
      correctCount,
      totalQuestions,
      totalScore: score,
      passed: score >= 5.0,
      submitTime: new Date().toISOString()
    });
  }
};

exports.getStudentAttempts = async (req, res) => {
  const userId = req.user?.id || 3;
  try {
    let attempts = [];
    try {
      const [rows] = await pool.query(`
        SELECT ea.id AS attempt_id, ea.session_id, ea.user_id, ea.start_time, ea.submit_time,
               ea.total_score, ea.status,
               es.session_code,
               DATE_FORMAT(es.start_time, '%d/%m/%Y') AS exam_date,
               CONCAT(DATE_FORMAT(es.start_time, '%H:%i'), ' - ', DATE_FORMAT(es.end_time, '%H:%i')) AS time_range,
               e.title AS exam_title, e.duration_minutes, e.total_questions, e.passing_score,
               s.subject_code, s.subject_name,
               (SELECT COUNT(*) FROM proctoring_logs pl WHERE pl.attempt_id = ea.id) AS violation_count
        FROM exam_attempts ea
        JOIN exam_sessions es ON ea.session_id = es.id
        JOIN exams e ON es.exam_id = e.id
        JOIN subjects s ON e.subject_id = s.id
        WHERE ea.user_id = ?
        ORDER BY ea.id DESC
      `, [userId]);
      attempts = rows.map((r) => ({
        ...r,
        id: r.attempt_id,
        passed: Number(r.total_score) >= Number(r.passing_score || 5.0),
        status_label:
          r.status === 'FORCE_SUBMITTED'
            ? 'Bị thu bài'
            : r.status === 'SUBMITTED'
              ? 'Đã nộp bài'
              : r.status === 'IN_PROGRESS'
                ? 'Đang làm bài'
                : r.status
      }));
    } catch {
      attempts = (fallbackStore.attempts || [])
        .filter((a) => a.user_id === userId)
        .map((a) => ({
          ...a,
          attempt_id: a.id,
          status_label:
            a.status === 'FORCE_SUBMITTED'
              ? 'Bị thu bài'
              : a.status === 'SUBMITTED'
                ? 'Đã nộp bài'
                : 'Đang làm bài',
          passed: Number(a.total_score) >= 5.0
        }));
    }
    return res.json({ attempts });
  } catch (err) {
    return res.status(500).json({ message: 'Không thể tải lịch sử thi: ' + err.message });
  }
};

exports.getAttemptDetail = async (req, res) => {
  const { id } = req.params;
  const userId = req.user?.id;
  try {
    let attempt = null;
    let details = [];
    let logs = [];
    try {
      const [[att]] = await pool.query(`
        SELECT ea.*, es.session_code, e.title AS exam_title, s.subject_name, s.subject_code
        FROM exam_attempts ea
        JOIN exam_sessions es ON ea.session_id = es.id
        JOIN exams e ON es.exam_id = e.id
        JOIN subjects s ON e.subject_id = s.id
        WHERE ea.id = ?
      `, [id]);
      attempt = att;
      const [detailRows] = await pool.query(`
        SELECT ad.*, q.content, CONCAT('Q_', q.id) AS question_code,
               a.answer_text, a.answer_text AS selected_text, a.is_correct,
               (SELECT ans.answer_text FROM answers ans WHERE ans.question_id = q.id AND ans.is_correct = 1 LIMIT 1) AS correct_text
        FROM attempt_details ad
        JOIN questions q ON ad.question_id = q.id
        LEFT JOIN answers a ON ad.selected_answer_id = a.id
        WHERE ad.attempt_id = ?
      `, [id]);
      details = detailRows;
      const [logRows] = await pool.query(`
        SELECT * FROM proctoring_logs WHERE attempt_id = ? ORDER BY timestamp DESC
      `, [id]);
      logs = logRows;
    } catch {
      attempt = (fallbackStore.attempts || []).find((a) => a.id === Number(id)) || null;
      const savedAnswers = (fallbackStore.attemptDetails && fallbackStore.attemptDetails[id]) || {};
      details = (fallbackStore.questions || []).map((q) => {
        const selectedId = savedAnswers[q.id];
        const selectedAns = q.answers.find((a) => a.id === selectedId);
        const correctAns = q.answers.find((a) => a.is_correct);
        return {
          question_id: q.id,
          question_code: q.question_code,
          content: q.content,
          selected_answer_id: selectedId,
          selected_text: selectedAns?.answer_text || 'Chưa trả lời',
          correct_text: correctAns?.answer_text || '',
          is_correct: selectedAns?.is_correct || false
        };
      });
      logs = (fallbackStore.proctoringLogs || []).filter((l) => l.attempt_id === Number(id));
    }

    if (!attempt) {
      return res.status(404).json({ message: 'Không tìm thấy lượt thi' });
    }

    if (req.user?.role_name !== 'TEACHER' && Number(attempt.user_id) !== Number(userId)) {
      return res.status(403).json({ message: 'Bạn không có quyền xem chi tiết lượt thi này.' });
    }

    return res.json({ attempt, details, logs });
  } catch (err) {
    return res.status(500).json({ message: 'Lỗi tải chi tiết bài thi: ' + err.message });
  }
};

exports.getStudentSessions = async (req, res) => {
  try {
    let sessions = [];
    try {
      const [rows] = await pool.query(`
        SELECT es.id AS session_id, es.session_code, es.start_time, es.end_time, es.is_active,
               e.id AS exam_id, e.title, e.duration_minutes, e.total_questions, e.passing_score,
               s.subject_code, s.subject_name
        FROM exam_sessions es
        JOIN exams e ON es.exam_id = e.id
        JOIN subjects s ON e.subject_id = s.id
        ORDER BY es.start_time DESC
      `);
      sessions = rows.map((r) => ({
        ...r,
        id: r.session_id,
        status: r.is_active ? 'OPEN' : 'COMPLETED',
        status_label: r.is_active ? 'Đang mở' : 'Đã kết thúc'
      }));
    } catch {
      sessions = [...(fallbackStore.sessions || [])];
    }
    return res.json({ sessions });
  } catch (err) {
    return res.status(500).json({ message: 'Không thể tải danh sách ca thi: ' + err.message });
  }
};

exports.submitCheckin = async (req, res) => {
  const userId = req.user?.id || 3;
  const studentCode = req.user?.username || req.body?.studentCode || 'SV2026001';
  const safeStudentCode = String(studentCode).replace(/[^a-zA-Z0-9_-]/g, '_');
  let fullName = req.body?.fullName || req.user?.full_name;

  if (!fullName) {
    try {
      const [rows] = await pool.query(
        `SELECT full_name FROM users WHERE username = ? LIMIT 1`,
        [studentCode]
      );
      if (rows && rows.length > 0 && rows[0].full_name) {
        fullName = rows[0].full_name;
      }
    } catch {
      // ignore
    }
  }

  if (!fullName) {
    const foundUser = (fallbackStore.users || []).find(u => u.username === studentCode);
    if (foundUser?.full_name) fullName = foundUser.full_name;
  }

  if (!fullName) {
    fullName = 'Thí sinh ' + studentCode;
  }

  const { sessionCode, imageBase64, micOk = true, cameraOk = true, faceCount = 1, simulatedFaceCount, faceSignature } = req.body;
  const actualFaceCount = Number(simulatedFaceCount !== undefined ? simulatedFaceCount : faceCount) || 1;

  let snapshotUrl = '/uploads/evidence_default.jpg';
  if (imageBase64 && imageBase64.includes('base64,')) {
    try {
      const fs = require('fs');
      const path = require('path');
      const base64Data = imageBase64.split('base64,')[1];
      const fileName = `checkin_${safeStudentCode}_${Date.now()}.jpg`;
      const uploadDir = path.join(__dirname, '..', 'uploads');
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      fs.writeFileSync(path.join(uploadDir, fileName), Buffer.from(base64Data, 'base64'));
      snapshotUrl = `/uploads/${fileName}`;
    } catch (e) {
      console.warn('Lỗi lưu ảnh checkin:', e.message);
    }
  }

  const maxId = (fallbackStore.checkinRequests || []).reduce((max, r) => Math.max(max, r.id || 0), 0);
  const newReq = {
    id: maxId + 1,
    student_id: userId,
    student_code: studentCode,
    full_name: fullName,
    session_code: sessionCode || 'EXAM88',
    session_title: 'Kiểm tra giữa kỳ: An toàn thông tin & Khảo thí AI',
    snapshot_url: snapshotUrl,
    snapshot_base64: imageBase64 || null,
    mic_ready: Boolean(micOk),
    camera_ready: Boolean(cameraOk),
    face_count: actualFaceCount,
    face_signature: Array.isArray(faceSignature) ? faceSignature : null,
    euclidean_distance: actualFaceCount >= 2 ? 0.72 : 0.22,
    status: 'PENDING',
    created_at: new Date().toISOString()
  };

  if (!fallbackStore.checkinRequests) fallbackStore.checkinRequests = [];
  fallbackStore.checkinRequests = fallbackStore.checkinRequests.filter(
    r => !(r.student_code === studentCode && r.session_code === newReq.session_code && r.status === 'PENDING')
  );
  fallbackStore.checkinRequests.unshift(newReq);

  try {
    const io = req.app.get('io');
    if (io) {
      io.to('TEACHERS').emit('teacher:new_checkin_request', newReq);
    }
  } catch (err) {
    console.warn('Lỗi emit socket checkin:', err.message);
  }

  return res.json({
    success: true,
    checkinId: newReq.id,
    status: 'PENDING',
    message: 'Yêu cầu check-in đã được gửi tới Giám thị. Vui lòng chờ duyệt.'
  });
};

exports.getCheckinStatus = async (req, res) => {
  const studentCode = req.user?.username || 'SV2026001';
  const sessionCode = req.query?.sessionCode || 'EXAM88';

  const userReq = (fallbackStore.checkinRequests || []).find(
    r => r.student_code === studentCode && (!sessionCode || r.session_code === sessionCode)
  );

  if (!userReq) {
    return res.json({ status: 'NONE', message: 'Chưa có yêu cầu check-in' });
  }

  return res.json({
    status: userReq.status,
    checkinId: userReq.id,
    reason: userReq.reject_reason || null,
    updated_at: userReq.decided_at || userReq.updated_at || userReq.created_at
  });
};

exports.submitSupportRequest = async (req, res) => {
  const { sessionCode, category, message, attemptId } = req.body;
  const studentCode = req.user?.username || req.body?.studentCode || 'SV2026001';
  let fullName = req.user?.full_name || req.body?.fullName;

  if (!fullName) {
    const foundUser = (fallbackStore.users || []).find((u) => u.username === studentCode);
    fullName = foundUser?.full_name || ('Thí sinh ' + studentCode);
  }

  const newRequest = {
    id: Date.now(),
    student_code: studentCode,
    full_name: fullName,
    session_code: sessionCode || 'EXAM88',
    attempt_id: attemptId || null,
    category: category || 'REENTRY_REQUEST',
    message: message || 'Xin giám thị hỗ trợ kỹ thuật / duyệt vào lại phòng thi.',
    status: 'PENDING',
    reply_message: null,
    created_at: new Date().toISOString()
  };

  if (!fallbackStore.supportRequests) {
    fallbackStore.supportRequests = [];
  }
  fallbackStore.supportRequests.unshift(newRequest);

  const io = req.app.get('io');
  if (io) {
    io.to('TEACHERS').emit('teacher:new_support_request', newRequest);
  }

  return res.json({
    success: true,
    message: 'Yêu cầu hỗ trợ đã được chuyển tiếp trực tiếp tới Giám thị phòng thi.',
    request: newRequest
  });
};

exports.getStudentSupportRequests = async (req, res) => {
  const studentCode = req.user?.username || 'SV2026001';
  const list = (fallbackStore.supportRequests || []).filter(
    (r) => r.student_code === studentCode
  );
  return res.json(list);
};
