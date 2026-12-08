import React, { useState, useEffect, useMemo } from 'react';
import { apiRequest } from '../services/api';
import './SessionModal.css';

function extractStartTime(rangeStr) {
  const match = String(rangeStr || '').match(/(\d{1,2}:\d{2})/);
  if (!match) return '08:00';
  const [h, m] = match[1].split(':').map(Number);
  return `${String(Math.min(23, Math.max(0, h || 0))).padStart(2, '0')}:${String(Math.min(59, Math.max(0, m || 0))).padStart(2, '0')}`;
}

function buildTimeRange(startTimeStr, durationMins) {
  const start = extractStartTime(startTimeStr);
  const [h, m] = start.split(':').map(Number);
  const mins = Math.max(5, Number(durationMins) || 60);
  const totalEnd = (h * 60 + m + mins) % (24 * 60);
  const endH = String(Math.floor(totalEnd / 60)).padStart(2, '0');
  const endM = String(totalEnd % 60).padStart(2, '0');
  return `${start} - ${endH}:${endM}`;
}

export default function SessionModal({
  isOpen,
  session,
  subjects = [],
  exams = [],
  onClose,
  token,
  onSessionSaved,
  onExamCreated
}) {
  const isEditing = Boolean(session && session.id);

  const [sessionCode, setSessionCode] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [examMode, setExamMode] = useState('EXISTING'); // 'EXISTING' | 'RANDOM'
  const [examId, setExamId] = useState('');
  const [randomQuestionCount, setRandomQuestionCount] = useState(40);
  const [title, setTitle] = useState('');
  const [room, setRoom] = useState('Phòng thi Trực tuyến 01');
  const [examDate, setExamDate] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [durationMinutes, setDurationMinutes] = useState(60);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Các bộ đề thi thuộc môn học đang chọn
  const subjectExams = useMemo(() => {
    if (!subjectId) return exams || [];
    return (exams || []).filter((ex) => String(ex.subject_id) === String(subjectId));
  }, [exams, subjectId]);

  const selectedSubject = useMemo(
    () => (subjects || []).find((s) => String(s.id) === String(subjectId)) || null,
    [subjects, subjectId]
  );

  useEffect(() => {
    if (isOpen) {
      if (session) {
        const linkedExam = (exams || []).find((ex) => String(ex.id) === String(session.exam_id));
        const initSubjId = linkedExam?.subject_id || subjects[0]?.id || '';
        setSessionCode(session.session_code || '');
        setSubjectId(String(initSubjId));
        setExamMode('EXISTING');
        setExamId(String(session.exam_id || linkedExam?.id || ''));
        setRandomQuestionCount(40);
        setTitle(session.title || '');
        setRoom(session.room || 'Phòng thi Trực tuyến 01');
        setExamDate(session.exam_date || new Date().toLocaleDateString('vi-VN'));
        setStartTime(extractStartTime(session.time_range));
        setDurationMinutes(session.duration_minutes || 60);
      } else {
        const initSubj = subjects[0] || null;
        const initSubjId = initSubj ? String(initSubj.id) : '';
        const matchingExams = (exams || []).filter((ex) => String(ex.subject_id) === initSubjId);
        const firstExam = matchingExams[0] || null;

        const randomCode = initSubj
          ? `${initSubj.subject_code}_CA${Math.floor(10 + Math.random() * 90)}`
          : `EXAM${Math.floor(10 + Math.random() * 90)}`;
        setSessionCode(randomCode);
        setSubjectId(initSubjId);
        setExamMode(firstExam ? 'EXISTING' : 'RANDOM');
        setExamId(firstExam ? String(firstExam.id) : '');
        setRandomQuestionCount(40);
        setTitle(initSubj ? `Ca thi môn ${initSubj.subject_name}` : '');
        setRoom('Phòng thi Trực tuyến 01');
        setExamDate(new Date().toLocaleDateString('vi-VN'));
        setStartTime('08:00');
        setDurationMinutes(firstExam?.duration_minutes || 60);
      }
      setErrorMsg('');
    }
  }, [isOpen, session, subjects, exams]);

  if (!isOpen) return null;

  const handleSubjectChange = (newSubjId) => {
    setSubjectId(newSubjId);
    const subjObj = (subjects || []).find((s) => String(s.id) === String(newSubjId));
    const matching = (exams || []).filter((ex) => String(ex.subject_id) === String(newSubjId));

    if (matching.length > 0) {
      setExamId(String(matching[0].id));
      if (!isEditing) {
        setDurationMinutes(matching[0].duration_minutes || 60);
      }
    } else {
      setExamId('');
      setExamMode('RANDOM');
    }

    if (!isEditing && subjObj) {
      setSessionCode(`${subjObj.subject_code}_CA${Math.floor(10 + Math.random() * 90)}`);
      setTitle(`Ca thi môn ${subjObj.subject_name}`);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!sessionCode.trim()) {
      setErrorMsg('Vui lòng nhập mã phòng thi / ca thi.');
      return;
    }
    if (!subjectId && subjects.length > 0) {
      setErrorMsg('Vui lòng chọn môn thi.');
      return;
    }
    if (!title.trim()) {
      setErrorMsg('Vui lòng nhập tiêu đề ca thi.');
      return;
    }
    if (examMode === 'EXISTING' && !examId) {
      setErrorMsg('Môn học này chưa có đề thi sẵn. Vui lòng chọn chế độ "Tạo đề ngẫu nhiên từ ngân hàng câu hỏi".');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      let resolvedExamId = examId;

      // Nếu chọn chế độ tạo đề ngẫu nhiên từ ngân hàng câu hỏi của môn đã chọn
      if (examMode === 'RANDOM') {
        const numQ = Math.max(5, Math.min(200, Number(randomQuestionCount) || 40));
        const subjCode = selectedSubject?.subject_code || 'EX';
        const nextIdx = subjectExams.length + 1;
        const randomExamCode = `${subjCode}_DE${nextIdx}_RD`;
        const randomExamTitle = `Đề ${nextIdx} (Ngẫu nhiên ${numQ} câu)`;

        const examRes = await apiRequest('/teacher/exams', {
          method: 'POST',
          token,
          body: {
            exam_code: randomExamCode,
            title: randomExamTitle,
            subject_id: Number(subjectId) || 1,
            duration_minutes: Number(durationMinutes) || 60,
            total_questions: numQ,
            passing_score: 5.0,
            shuffle_questions: true,
            shuffle_answers: true,
            status: 'ACTIVE'
          }
        });

        const createdExam = examRes.exam;
        if (!createdExam?.id) {
          throw new Error('Không thể khởi tạo đề thi ngẫu nhiên từ ngân hàng câu hỏi.');
        }
        resolvedExamId = createdExam.id;
        if (onExamCreated) {
          onExamCreated(createdExam);
        }
      }

      const payload = {
        session_code: sessionCode.trim().toUpperCase(),
        title: title.trim(),
        exam_id: Number(resolvedExamId) || (exams[0]?.id || 1),
        room: room.trim() || 'Phòng thi Trực tuyến',
        exam_date: examDate,
        time_range: buildTimeRange(startTime, durationMinutes),
        duration_minutes: Number(durationMinutes) || 60,
        security_config: session?.security_config || {
          require_face_check: true,
          max_face_distance: 0.60,
          detect_multiple_faces: true,
          detect_tab_switch: true,
          require_fullscreen: true,
          prevent_copy_paste: true,
          max_violations: 3
        }
      };

      let response;
      if (isEditing) {
        response = await apiRequest(`/teacher/sessions/${session.id || session.session_id}`, {
          method: 'PUT',
          token,
          body: payload
        });
      } else {
        response = await apiRequest('/teacher/sessions', {
          method: 'POST',
          token,
          body: payload
        });
      }

      const saved = response.session || {
        id: session?.id || Date.now(),
        ...payload
      };

      onSessionSaved(saved);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Có lỗi xảy ra khi lưu phòng thi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="eg-modal-overlay" onClick={onClose}>
      <div className="eg-modal-container eg-session-modal" onClick={(e) => e.stopPropagation()}>
        <div className="eg-modal-header">
          <div>
            <h3 className="eg-modal-title">
              {isEditing ? 'Sửa thông tin phòng thi / Ca thi' : 'Tạo phòng thi / Ca thi trực tuyến mới'}
            </h3>
            <p className="eg-modal-subtitle">
              Chọn môn thi, liên kết bộ đề có sẵn hoặc tạo nhanh đề ngẫu nhiên từ ngân hàng câu hỏi.
            </p>
          </div>
          <button type="button" className="eg-modal-close" onClick={onClose} title="Đóng">✕</button>
        </div>

        {errorMsg && <div className="eg-modal-alert-error" role="alert">{errorMsg}</div>}

        <form onSubmit={handleSubmit} className="eg-modal-form">
          <div className="eg-form-section-title" style={{ marginTop: 0 }}>
            1. Chọn môn thi & Nguồn đề thi
          </div>

          <div className="eg-modal-grid-2">
            <div className="eg-form-group">
              <label className="eg-form-label">
                Môn thi <span className="eg-required">*</span>
              </label>
              <select
                className="eg-select"
                value={subjectId}
                onChange={(e) => handleSubjectChange(e.target.value)}
              >
                {subjects.length === 0 ? (
                  <option value={1}>BS6002 — Giải tích</option>
                ) : (
                  subjects.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.subject_code} — {s.subject_name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">
                Mã ca thi / phòng thi <span className="eg-required">*</span>
              </label>
              <input
                type="text"
                className="eg-input eg-monospace-input"
                placeholder="VD: BS6002_CA1"
                value={sessionCode}
                onChange={(e) => setSessionCode(e.target.value.toUpperCase())}
              />
            </div>
          </div>

          {/* Chọn nguồn đề: Đề có sẵn hoặc Tạo ngẫu nhiên từ ngân hàng câu hỏi */}
          <div className="eg-form-group">
            <label className="eg-form-label">Nguồn đề thi cho ca thi</label>
            <div className="eg-mode-switch">
              <button
                type="button"
                className={`eg-mode-btn ${examMode === 'EXISTING' ? 'is-active' : ''}`}
                onClick={() => {
                  setExamMode('EXISTING');
                  if (!examId && subjectExams.length > 0) {
                    setExamId(String(subjectExams[0].id));
                  }
                }}
              >
                Chọn đề có sẵn ({subjectExams.length} đề)
              </button>
              <button
                type="button"
                className={`eg-mode-btn ${examMode === 'RANDOM' ? 'is-active' : ''}`}
                onClick={() => setExamMode('RANDOM')}
              >
                Tạo đề ngẫu nhiên từ ngân hàng câu hỏi
              </button>
            </div>
          </div>

          {examMode === 'EXISTING' ? (
            <div className="eg-form-group">
              <label className="eg-form-label">
                Chọn đề thi của môn {selectedSubject ? selectedSubject.subject_name : ''} <span className="eg-required">*</span>
              </label>
              {subjectExams.length === 0 ? (
                <div className="eg-modal-inline-hint">
                  Môn học này chưa có đề thi nào trong bộ đề. Hãy chuyển sang mục <strong>"Tạo đề ngẫu nhiên từ ngân hàng câu hỏi"</strong> ở trên.
                </div>
              ) : (
                <select
                  className="eg-select"
                  value={examId}
                  onChange={(e) => {
                    setExamId(e.target.value);
                    const sel = subjectExams.find((ex) => String(ex.id) === String(e.target.value));
                    if (sel && sel.duration_minutes) {
                      setDurationMinutes(sel.duration_minutes);
                    }
                  }}
                >
                  {subjectExams.map((ex) => (
                    <option key={ex.id} value={String(ex.id)}>
                      {ex.title} ({ex.exam_code}) — {ex.total_questions || 40} câu · {ex.duration_minutes || 60} phút
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div className="eg-modal-random-box">
              <div className="eg-form-group" style={{ flex: '0 0 150px' }}>
                <label className="eg-form-label">Số câu hỏi ngẫu nhiên</label>
                <input
                  type="number"
                  min="5"
                  max="200"
                  className="eg-input"
                  value={randomQuestionCount}
                  onChange={(e) => setRandomQuestionCount(e.target.value)}
                />
              </div>
              <div className="eg-modal-random-desc">
                Hệ thống sẽ tự động tạo mới 1 đề thi gồm <strong>{randomQuestionCount || 40} câu</strong> lấy ngẫu nhiên từ ngân hàng câu hỏi môn{' '}
                <strong>{selectedSubject?.subject_name || 'đã chọn'}</strong> (luôn đảo thứ tự câu hỏi và đáp án).
              </div>
            </div>
          )}

          <div className="eg-form-section-title">
            2. Thông tin lịch thi & Phòng thi
          </div>

          <div className="eg-form-group">
            <label className="eg-form-label">
              Tên / Tiêu đề ca thi <span className="eg-required">*</span>
            </label>
            <input
              type="text"
              className="eg-input"
              placeholder="VD: Kiểm tra Giữa kỳ môn Giải tích..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="eg-modal-grid-3 eg-session-schedule-grid">
            <div className="eg-form-group">
              <label className="eg-form-label">Phòng máy / Địa điểm</label>
              <input
                type="text"
                className="eg-input"
                placeholder="VD: Phòng thi Trực tuyến 01"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
              />
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">Ngày thi</label>
              <input
                type="text"
                className="eg-input"
                placeholder="VD: 05/12/2026"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
              />
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">Khung giờ & Thời lượng</label>
              <div className="eg-inline-inputs">
                <input
                  type="time"
                  className="eg-input eg-time-input"
                  title="Giờ bắt đầu"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
                <input
                  type="number"
                  min="5"
                  max="360"
                  className="eg-input eg-duration-input"
                  title="Thời lượng làm bài (phút)"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="eg-modal-actions">
            <button type="button" className="eg-btn-cancel" onClick={onClose} disabled={loading}>
              Hủy bỏ
            </button>
            <button type="submit" className="eg-btn-submit" disabled={loading}>
              {loading
                ? 'Đang khởi tạo...'
                : isEditing
                  ? 'Cập nhật ca thi'
                  : examMode === 'RANDOM'
                    ? '+ Tạo đề ngẫu nhiên & Mở ca thi'
                    : '+ Khởi tạo phòng thi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
