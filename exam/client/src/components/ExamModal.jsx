import React, { useState, useEffect } from 'react';
import { apiRequest } from '../services/api';
import './ExamModal.css';

export default function ExamModal({ isOpen, exam, subjects = [], defaultSubjectId = '', existingExams = [], onClose, token, onExamSaved }) {
  const isEditing = Boolean(exam && exam.id);

  const [examCode, setExamCode] = useState('');
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [totalQuestions, setTotalQuestions] = useState(40);
  const [passingScore, setPassingScore] = useState(5.0);
  const [status, setStatus] = useState('ACTIVE');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      if (exam) {
        setExamCode(exam.exam_code || '');
        setTitle(exam.title || '');
        setSubjectId(exam.subject_id || (subjects[0]?.id || ''));
        setDurationMinutes(exam.duration_minutes || 60);
        setTotalQuestions(exam.total_questions || 40);
        setPassingScore(exam.passing_score !== undefined ? exam.passing_score : 5.0);
        setStatus(exam.status || 'ACTIVE');
      } else {
        const initSubjId = defaultSubjectId || subjects[0]?.id || '';
        const subjObj = subjects.find((s) => String(s.id) === String(initSubjId));
        const subjExamsCount = (existingExams || []).filter(
          (ex) => String(ex.subject_id) === String(initSubjId)
        ).length;
        const nextNum = subjExamsCount + 1;
        setSubjectId(initSubjId);
        setExamCode(subjObj ? `${subjObj.subject_code}_DE${nextNum}` : `EXAM_${Date.now().toString().slice(-4)}`);
        setTitle(`Đề ${nextNum}`);
        setDurationMinutes(60);
        setTotalQuestions(40);
        setPassingScore(5.0);
        setStatus('ACTIVE');
      }
      setErrorMsg('');
    }
  }, [isOpen, exam, subjects, defaultSubjectId, existingExams]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('Vui lòng nhập tên / tiêu đề bộ đề thi.');
      return;
    }
    if (!durationMinutes || Number(durationMinutes) <= 0) {
      setErrorMsg('Thời gian làm bài phải lớn hơn 0 phút.');
      return;
    }
    if (!totalQuestions || Number(totalQuestions) <= 0) {
      setErrorMsg('Tổng số câu hỏi phải lớn hơn 0.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const numQ = Number(totalQuestions);
      const payload = {
        exam_code: examCode.trim() || `EXAM_${Date.now().toString().slice(-4)}`,
        title: title.trim(),
        subject_id: subjectId || (subjects[0]?.id || 1),
        duration_minutes: Number(durationMinutes),
        total_questions: numQ,
        passing_score: Number(passingScore),
        shuffle_questions: true,
        shuffle_answers: true,
        easy_count: 0,
        medium_count: numQ,
        hard_count: 0,
        variants_count: 4,
        status
      };

      let response;
      if (isEditing) {
        response = await apiRequest(`/teacher/exams/${exam.id}`, {
          method: 'PUT',
          token,
          body: payload
        });
      } else {
        response = await apiRequest('/teacher/exams', {
          method: 'POST',
          token,
          body: payload
        });
      }

      const saved = response.exam || {
        id: exam?.id || Date.now(),
        ...payload
      };

      onExamSaved(saved);
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Có lỗi xảy ra khi lưu bộ đề thi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="eg-modal-overlay" onClick={onClose}>
      <div className="eg-modal-container eg-exam-modal" onClick={(e) => e.stopPropagation()}>
        <div className="eg-modal-header">
          <div>
            <h3 className="eg-modal-title">
              {isEditing ? 'Sửa thông tin bộ đề thi' : 'Tạo bộ đề thi mới'}
            </h3>
            <p className="eg-modal-subtitle">
              Thiết lập môn học, thời lượng và số lượng câu hỏi. Đề thi luôn tự động đảo thứ tự câu hỏi và đáp án.
            </p>
          </div>
          <button type="button" className="eg-modal-close" onClick={onClose} title="Đóng">✕</button>
        </div>

        {errorMsg && <div className="eg-modal-alert-error" role="alert">{errorMsg}</div>}

        <form onSubmit={handleSubmit} className="eg-modal-form">
          {/* Group 1: Thông tin cơ bản */}
          <div className="eg-form-section-title">1. Thông tin chung bộ đề</div>

          <div className="eg-modal-grid-2">
            <div className="eg-form-group">
              <label className="eg-form-label">
                Mã đề thi gốc <span className="eg-required">*</span>
              </label>
              <input
                type="text"
                className="eg-input eg-monospace-input"
                placeholder="VD: EX_SEC_MID_2026"
                value={examCode}
                onChange={(e) => setExamCode(e.target.value)}
                autoFocus
              />
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">
                Môn học / Chủ đề <span className="eg-required">*</span>
              </label>
              <select
                className="eg-select"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.subject_code} — {s.subject_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="eg-form-group">
            <label className="eg-form-label">
              Tên / Tiêu đề bộ đề thi <span className="eg-required">*</span>
            </label>
            <input
              type="text"
              className="eg-input"
              placeholder="VD: Đề thi Giữa kỳ: An ninh Mạng và An toàn Thông tin..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          {/* Group 2: Cấu trúc & thời gian làm bài */}
          <div className="eg-form-section-title">2. Cấu trúc đề & Thời gian làm bài</div>

          <div className="eg-modal-grid-3">
            <div className="eg-form-group">
              <label className="eg-form-label">Thời gian thi (phút)</label>
              <input
                type="number"
                min="5"
                max="360"
                className="eg-input"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
              />
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">Tổng số câu hỏi</label>
              <input
                type="number"
                min="1"
                max="200"
                className="eg-input"
                value={totalQuestions}
                onChange={(e) => setTotalQuestions(e.target.value)}
              />
            </div>

            <div className="eg-form-group">
              <label className="eg-form-label">Điểm đạt (Thang 10)</label>
              <input
                type="number"
                min="0"
                max="10"
                step="0.5"
                className="eg-input"
                value={passingScore}
                onChange={(e) => setPassingScore(e.target.value)}
              />
            </div>
          </div>

          <div className="eg-modal-actions">
            <button type="button" className="eg-btn-cancel" onClick={onClose} disabled={loading}>
              Hủy bỏ
            </button>
            <button type="submit" className="eg-btn-submit" disabled={loading}>
              {loading ? 'Đang lưu...' : isEditing ? 'Cập nhật bộ đề' : '+ Tạo bộ đề thi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
