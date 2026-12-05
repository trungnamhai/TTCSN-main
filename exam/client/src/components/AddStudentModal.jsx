import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { apiRequest } from '../services/api';
import './AddStudentModal.css';

function normalizeText(str) {
  return String(str || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

function generateHauiEmail(fullName, studentCode) {
  const cleanCode = String(studentCode || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!cleanCode) return '';
  const normalized = normalizeText(fullName)
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return `${cleanCode}@haui.edu.vn`;
  const firstName = parts[parts.length - 1];
  const prefixWords = parts.slice(0, -1);
  const initials = prefixWords.slice(0, 2).map((w) => w[0]).join('');
  return `${firstName}${initials}.${cleanCode}@haui.edu.vn`;
}

function isCodeHeader(cell) {
  const t = normalizeText(cell).replace(/[^a-z0-9]/g, '');
  return (
    t.includes('masv') ||
    t.includes('masinhvien') ||
    t.includes('mssv') ||
    t.includes('studentcode') ||
    t === 'code' ||
    t === 'ma' ||
    t === 'username'
  );
}

function isNameHeader(cell) {
  const t = normalizeText(cell).replace(/[^a-z0-9]/g, '');
  return (
    t.includes('hovaten') ||
    t.includes('hoten') ||
    t.includes('fullname') ||
    t.includes('tensinhvien') ||
    t.includes('tensv') ||
    t === 'ten' ||
    t === 'name'
  );
}

function looksLikeStudentCode(val) {
  const s = String(val || '').trim();
  if (!s || /\s/.test(s)) return false;
  return /\d/.test(s) && s.length >= 4;
}

export default function AddStudentModal({
  isOpen,
  onClose,
  token,
  onStudentCreated
}) {
  const [mode, setMode] = useState('single'); // 'single' | 'excel'

  // Single student form states
  const [studentCode, setStudentCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('123456789');
  const [showPassword, setShowPassword] = useState(false);

  // Excel bulk import states
  const [excelFileName, setExcelFileName] = useState('');
  const [excelRows, setExcelRows] = useState([]);
  const [importSkipped, setImportSkipped] = useState([]);
  const excelInputRef = useRef(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode('single');
      setStudentCode('');
      setFullName('');
      setEmail('');
      setPassword('123456789');
      setExcelFileName('');
      setExcelRows([]);
      setImportSkipped([]);
      setError('');
      setSuccess('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const autoEmailPreview = generateHauiEmail(fullName, studentCode);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    const trimmedCode = studentCode.trim();
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim() || generateHauiEmail(trimmedName, trimmedCode);
    const trimmedPass = password.trim() || '123456789';

    if (!trimmedCode) {
      setError('Vui lòng nhập Mã sinh viên.');
      return;
    }
    if (!trimmedName) {
      setError('Vui lòng nhập Họ và tên sinh viên.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiRequest('/teacher/students', {
        method: 'POST',
        token,
        body: {
          student_code: trimmedCode,
          full_name: trimmedName,
          email: trimmedEmail,
          password: trimmedPass
        }
      });

      setSuccess(response.message || `Đã thêm học sinh ${trimmedName} thành công!`);

      if (onStudentCreated && response.student) {
        onStudentCreated(response.student);
      }

      setTimeout(() => {
        onClose();
      }, 1400);
    } catch (err) {
      setError(err.message || 'Không thể tạo tài khoản học sinh lúc này.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadSampleExcel = () => {
    const sampleData = [
      { 'Họ và tên': 'Nguyễn Văn An', 'Mã sinh viên': '2024605001' },
      { 'Họ và tên': 'Trần Thị Bích Ngọc', 'Mã sinh viên': '2024605002' },
      { 'Họ và tên': 'Lê Hoàng Minh', 'Mã sinh viên': '2024605003' }
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    ws['!cols'] = [{ wch: 26 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DanhSachSinhVien');
    XLSX.writeFile(wb, 'mau_nhap_sinh_vien_haui.xlsx');
  };

  const handleExcelFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setSuccess('');
    setImportSkipped([]);
    setExcelFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          setError('File Excel không có trang tính (sheet) nào.');
          setExcelRows([]);
          return;
        }
        const sheet = workbook.Sheets[firstSheetName];
        const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        const nonEmptyRows = matrix.filter(
          (row) => Array.isArray(row) && row.some((c) => String(c ?? '').trim() !== '')
        );

        if (nonEmptyRows.length === 0) {
          setError('File Excel trống, không có dữ liệu học sinh.');
          setExcelRows([]);
          return;
        }

        // Tìm dòng tiêu đề (nếu có) và xác định cột Mã SV + Họ và tên
        let headerRowIdx = -1;
        let codeColIdx = -1;
        let nameColIdx = -1;

        for (let r = 0; r < Math.min(5, nonEmptyRows.length); r++) {
          const row = nonEmptyRows[r];
          let foundCode = -1;
          let foundName = -1;
          row.forEach((cell, idx) => {
            if (foundCode === -1 && isCodeHeader(cell)) foundCode = idx;
            if (foundName === -1 && isNameHeader(cell)) foundName = idx;
          });
          if (foundCode !== -1 && foundName !== -1) {
            headerRowIdx = r;
            codeColIdx = foundCode;
            nameColIdx = foundName;
            break;
          }
        }

        // Nếu file không ghi dòng tiêu đề -> tự đoán 2 cột đầu có dữ liệu
        let startIdx = headerRowIdx + 1;
        if (headerRowIdx === -1) {
          startIdx = 0;
          const sampleRow = nonEmptyRows[0];
          const filledCols = [];
          sampleRow.forEach((cell, idx) => {
            if (String(cell ?? '').trim() !== '') filledCols.push(idx);
          });
          if (filledCols.length < 2) {
            setError('File Excel cần có ít nhất 2 cột: Họ và tên và Mã sinh viên.');
            setExcelRows([]);
            return;
          }
          const c0 = filledCols[0];
          const c1 = filledCols[1];
          if (looksLikeStudentCode(sampleRow[c0]) && !looksLikeStudentCode(sampleRow[c1])) {
            codeColIdx = c0;
            nameColIdx = c1;
          } else {
            nameColIdx = c0;
            codeColIdx = c1;
          }
        }

        const parsed = [];
        for (let r = startIdx; r < nonEmptyRows.length; r++) {
          const row = nonEmptyRows[r];
          const rawCode = String(row[codeColIdx] ?? '').trim();
          const rawName = String(row[nameColIdx] ?? '').trim();
          if (!rawCode && !rawName) continue;
          if (!rawCode || !rawName) continue;
          parsed.push({
            student_code: rawCode,
            full_name: rawName,
            email: generateHauiEmail(rawName, rawCode)
          });
        }

        if (parsed.length === 0) {
          setError('Không đọc được dòng học sinh hợp lệ nào. Hãy đảm bảo file có đủ 2 cột Họ và tên và Mã sinh viên.');
          setExcelRows([]);
          return;
        }

        setExcelRows(parsed);
      } catch (parseErr) {
        setError('Không thể đọc file Excel: ' + (parseErr.message || 'Định dạng tệp không hợp lệ.'));
        setExcelRows([]);
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const handleBulkImportSubmit = async () => {
    if (excelRows.length === 0) {
      setError('Vui lòng chọn file Excel chứa danh sách học sinh trước.');
      return;
    }
    setError('');
    setSuccess('');
    setImportSkipped([]);
    setLoading(true);

    try {
      const response = await apiRequest('/teacher/students/bulk-import', {
        method: 'POST',
        token,
        body: { students: excelRows }
      });

      const created = Array.isArray(response?.students) ? response.students : [];
      const skipped = Array.isArray(response?.skipped) ? response.skipped : [];
      setImportSkipped(skipped);
      setSuccess(response?.message || `Đã nhập thành công ${created.length} học sinh.`);

      if (onStudentCreated && created.length > 0) {
        created.forEach((st) => onStudentCreated(st));
      }

      if (skipped.length === 0) {
        setTimeout(() => {
          onClose();
        }, 1600);
      }
    } catch (err) {
      setError(err.message || 'Không thể nhập danh sách học sinh từ Excel.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="asm-overlay" onClick={onClose}>
      <div
        className={`asm-modal ${mode === 'excel' ? 'is-wide' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="asm-title"
      >
        {/* Header modal */}
        <div className="asm-header">
          <div className="asm-header-icon-wrap">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="8.5" cy="7" r="4" />
              <line x1="20" y1="8" x2="20" y2="14" />
              <line x1="23" y1="11" x2="17" y2="11" />
            </svg>
          </div>
          <div className="asm-header-text">
            <h2 id="asm-title" className="asm-title">
              Thêm tài khoản học sinh
            </h2>
            <p className="asm-subtitle">
              Thêm từng học sinh hoặc nhập nhanh hàng loạt bằng file Excel
            </p>
          </div>
          <button
            type="button"
            className="asm-close-btn"
            onClick={onClose}
            aria-label="Đóng"
          >
            ✕
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="asm-mode-tabs">
          <button
            type="button"
            className={`asm-mode-tab ${mode === 'single' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('single');
              setError('');
              setSuccess('');
            }}
          >
            Thêm từng học sinh
          </button>
          <button
            type="button"
            className={`asm-mode-tab ${mode === 'excel' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('excel');
              setError('');
              setSuccess('');
            }}
          >
            Nhập nhanh bằng Excel (.xlsx)
          </button>
        </div>

        {/* Thông báo lỗi / thành công */}
        {error && (
          <div className="asm-alert asm-alert-error" role="alert">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="asm-alert asm-alert-success" role="status">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
            <span>{success}</span>
          </div>
        )}

        {mode === 'single' ? (
          /* Form thêm tài khoản lẻ */
          <form onSubmit={handleSubmit} className="asm-form">
            <div className="asm-form-row">
              <div className="asm-form-group">
                <label className="asm-label" htmlFor="asm-code">
                  Mã sinh viên <span className="asm-required">*</span>
                </label>
                <input
                  id="asm-code"
                  type="text"
                  className="asm-input"
                  placeholder="VD: 2024605001"
                  value={studentCode}
                  onChange={(e) => setStudentCode(e.target.value)}
                  autoComplete="off"
                  required
                />
              </div>

              <div className="asm-form-group">
                <label className="asm-label" htmlFor="asm-name">
                  Họ và tên <span className="asm-required">*</span>
                </label>
                <input
                  id="asm-name"
                  type="text"
                  className="asm-input"
                  placeholder="VD: Bùi Minh Nhật"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  required
                />
              </div>
            </div>

            <div className="asm-form-group">
              <label className="asm-label" htmlFor="asm-email">
                Địa chỉ Email (Tự động theo chuẩn @haui.edu.vn nếu để trống)
              </label>
              <input
                id="asm-email"
                type="email"
                className="asm-input"
                placeholder={autoEmailPreview || 'VD: nhatbm.2024603201@haui.edu.vn'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </div>

            <div className="asm-form-group">
              <label className="asm-label" htmlFor="asm-pwd">
                Mật khẩu ban đầu
              </label>
              <div className="asm-input-wrap">
                <input
                  id="asm-pwd"
                  type={showPassword ? 'text' : 'password'}
                  className="asm-input"
                  placeholder="Mặc định: 123456789"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="asm-eye-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showPassword ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
              <span className="asm-hint">
                Mật khẩu mặc định là <strong>123456789</strong>. Học sinh có thể tự đổi sau khi đăng nhập.
              </span>
            </div>

            <div className="asm-actions">
              <button
                type="button"
                className="asm-btn-cancel"
                onClick={onClose}
                disabled={loading}
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                className="asm-btn-submit"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <span className="asm-spinner" />
                    Đang khởi tạo...
                  </>
                ) : (
                  '+ Thêm học sinh'
                )}
              </button>
            </div>
          </form>
        ) : (
          /* Nhập nhanh hàng loạt từ file Excel */
          <div className="asm-excel-body">
            <div className="asm-excel-guide">
              <div>
                <strong>Quy định file Excel (.xlsx, .xls, .csv):</strong>
                <p>
                  Chỉ cần 2 cột: <strong>Họ và tên</strong> và <strong>Mã sinh viên</strong>. Hệ thống tự động tạo Email dạng{' '}
                  <code>tên + 2 chữ đầu họ &amp; tên đệm . mã sv @haui.edu.vn</code> và đặt mật khẩu mặc định <code>123456789</code>.
                </p>
              </div>
              <button
                type="button"
                className="asm-sample-btn"
                onClick={handleDownloadSampleExcel}
              >
                ⬇ Tải file mẫu (.xlsx)
              </button>
            </div>

            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              style={{ display: 'none' }}
              onChange={handleExcelFileChange}
            />

            <div
              className="asm-excel-dropzone"
              onClick={() => excelInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') excelInputRef.current?.click();
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="1.8">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="12" y1="18" x2="12" y2="12" />
                <polyline points="9 15 12 12 15 15" />
              </svg>
              <div>
                <strong>
                  {excelFileName ? `Đã chọn: ${excelFileName}` : 'Nhấn để chọn file Excel danh sách sinh viên'}
                </strong>
                <span>Hỗ trợ .xlsx, .xls, .csv · Tự động nhận diện cột Họ tên &amp; Mã SV</span>
              </div>
            </div>

            {excelRows.length > 0 && (
              <div className="asm-excel-preview">
                <div className="asm-excel-preview-head">
                  <span>Xem trước danh sách ({excelRows.length} sinh viên)</span>
                  <span className="asm-excel-pwd-tag">Mật khẩu tự động: 123456789</span>
                </div>
                <div className="asm-excel-table-wrap">
                  <table className="asm-excel-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Mã SV</th>
                        <th>Họ và tên</th>
                        <th>Email tự động (@haui.edu.vn)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {excelRows.slice(0, 100).map((row, idx) => (
                        <tr key={`${row.student_code}-${idx}`}>
                          <td>{idx + 1}</td>
                          <td><code>{row.student_code}</code></td>
                          <td><strong>{row.full_name}</strong></td>
                          <td className="asm-excel-email-cell">{row.email}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {excelRows.length > 100 && (
                    <div className="asm-excel-more">
                      ...và còn {excelRows.length - 100} sinh viên khác sẽ được nhập cùng lúc.
                    </div>
                  )}
                </div>
              </div>
            )}

            {importSkipped.length > 0 && (
              <div className="asm-skipped-box">
                <strong>Các dòng bị bỏ qua ({importSkipped.length}):</strong>
                <ul>
                  {importSkipped.slice(0, 8).map((item, idx) => (
                    <li key={idx}>
                      <code>{item.student_code}</code> ({item.full_name}): {item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="asm-actions">
              <button
                type="button"
                className="asm-btn-cancel"
                onClick={onClose}
                disabled={loading}
              >
                Đóng
              </button>
              <button
                type="button"
                className="asm-btn-submit"
                onClick={handleBulkImportSubmit}
                disabled={loading || excelRows.length === 0}
              >
                {loading ? (
                  <>
                    <span className="asm-spinner" />
                    Đang nhập danh sách...
                  </>
                ) : (
                  `+ Nhập nhanh ${excelRows.length > 0 ? `${excelRows.length} ` : ''}học sinh`
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
