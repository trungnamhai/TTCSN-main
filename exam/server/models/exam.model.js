/**
 * Lớp truy cập dữ liệu kết hợp MySQL (bảng users, exams, exam_sessions, questions, answers,
 * exam_attempts, attempt_details, proctoring_logs) và bộ nhớ đệm dự phòng nếu MySQL chưa bật.
 */
const pool = require('../config/db');

const fallbackStore = {
  users: [
    {
      id: 1,
      role_id: 2,
      role_name: 'TEACHER',
      username: 'ThsPhamTheAnh',
      full_name: 'ThS. Phạm Thế Anh',
      email: 'thphamtheanh@examguard.edu.vn',
      face_embedding: null
    },
    {
      id: 2,
      role_id: 3,
      role_name: 'STUDENT',
      username: '2024603201',
      full_name: 'Bùi Minh Nhật',
      email: 'nhatbm.2024603201@haui.edu.vn',
      face_embedding: '[0.124, -0.082, 0.311, 0.045, -0.192, 0.278, 0.091, -0.144]'
    },
    {
      id: 3,
      role_id: 3,
      role_name: 'STUDENT',
      username: '2024604243',
      full_name: 'Trần Văn Trung',
      email: 'trungtv.2024604243@haui.edu.vn',
      face_embedding: '[0.124, -0.082, 0.311, 0.045, -0.192, 0.278, 0.091, -0.144]'
    },
    {
      id: 4,
      role_id: 3,
      role_name: 'STUDENT',
      username: '2024604304',
      full_name: 'Trần Hoàng Nam',
      email: 'namth.2024604304@haui.edu.vn',
      face_embedding: null
    },
    {
      id: 5,
      role_id: 3,
      role_name: 'STUDENT',
      username: '2024603775',
      full_name: 'Trịnh Đình Mạnh',
      email: 'manhtd.2024603775@haui.edu.vn',
      face_embedding: null
    },
    {
      id: 6,
      role_id: 3,
      role_name: 'STUDENT',
      username: '2024603200',
      full_name: 'Nhữ Quốc Trường',
      email: 'truongnq.2024603200@haui.edu.vn',
      face_embedding: null
    }
  ],
  session: {
    id: 1,
    exam_id: 1,
    session_code: 'BS6002_CA1',
    title: 'Kiểm tra học phần: Giải tích',
    subject_code: 'BS6002',
    subject_name: 'Giải tích',
    duration_minutes: 45,
    total_questions: 20,
    passing_score: 5.0,
    shuffle_questions: 1,
    shuffle_answers: 1,
    is_active: 1
  },
  subjects: [
    {
      id: 1,
      subject_code: 'BS6002',
      subject_name: 'Giải tích',
      description: '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 1',
      total_questions: 1,
      created_at: '2026-10-01'
    },
    {
      id: 2,
      subject_code: 'BS6001',
      subject_name: 'Đại số tuyến tính',
      description: '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 2',
      total_questions: 1,
      created_at: '2026-10-02'
    },
    {
      id: 3,
      subject_code: 'IT6016',
      subject_name: 'Kỹ thuật số',
      description: '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 2',
      total_questions: 1,
      created_at: '2026-10-03'
    },
    {
      id: 4,
      subject_code: 'BS6027',
      subject_name: 'Vật lý đại cương',
      description: '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 2',
      total_questions: 1,
      created_at: '2026-10-04'
    },
    {
      id: 5,
      subject_code: 'IT6035',
      subject_name: 'Toán rời rạc',
      description: '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 3',
      total_questions: 1,
      created_at: '2026-10-05'
    },
    {
      id: 6,
      subject_code: 'IT6082',
      subject_name: 'Nhập môn công nghệ phần mềm',
      description: '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 4',
      total_questions: 1,
      created_at: '2026-10-06'
    },
    {
      id: 7,
      subject_code: 'IT6066',
      subject_name: 'Phân tích thiết kế phần mềm',
      description: '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 4',
      total_questions: 1,
      created_at: '2026-10-07'
    },
    {
      id: 8,
      subject_code: 'IT6071',
      subject_name: 'Phát triển dự án công nghệ thông tin',
      description: '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 5',
      total_questions: 1,
      created_at: '2026-10-08'
    },
    {
      id: 9,
      subject_code: 'IT6100',
      subject_name: 'Thiết kế đồ hoạ 2D',
      description: '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 5',
      total_questions: 1,
      created_at: '2026-10-09'
    },
    {
      id: 10,
      subject_code: 'IT6039',
      subject_name: 'Thiết kế Web',
      description: '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 5',
      total_questions: 1,
      created_at: '2026-10-10'
    }
  ],
  exams: [
    {
      id: 1,
      exam_code: 'EX_BS6002_2026',
      title: 'Kiểm tra học phần: Giải tích',
      subject_id: 1,
      subject_code: 'BS6002',
      subject_name: 'Giải tích',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-01'
    },
    {
      id: 2,
      exam_code: 'EX_BS6001_2026',
      title: 'Kiểm tra học phần: Đại số tuyến tính',
      subject_id: 2,
      subject_code: 'BS6001',
      subject_name: 'Đại số tuyến tính',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-02'
    },
    {
      id: 3,
      exam_code: 'EX_IT6016_2026',
      title: 'Kiểm tra học phần: Kỹ thuật số',
      subject_id: 3,
      subject_code: 'IT6016',
      subject_name: 'Kỹ thuật số',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-03'
    },
    {
      id: 4,
      exam_code: 'EX_BS6027_2026',
      title: 'Kiểm tra học phần: Vật lý đại cương',
      subject_id: 4,
      subject_code: 'BS6027',
      subject_name: 'Vật lý đại cương',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-04'
    },
    {
      id: 5,
      exam_code: 'EX_IT6035_2026',
      title: 'Kiểm tra học phần: Toán rời rạc',
      subject_id: 5,
      subject_code: 'IT6035',
      subject_name: 'Toán rời rạc',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-05'
    },
    {
      id: 6,
      exam_code: 'EX_IT6082_2026',
      title: 'Kiểm tra học phần: Nhập môn công nghệ phần mềm',
      subject_id: 6,
      subject_code: 'IT6082',
      subject_name: 'Nhập môn công nghệ phần mềm',
      duration_minutes: 45,
      total_questions: 25,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 10,
      medium_count: 10,
      hard_count: 5,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-06'
    },
    {
      id: 7,
      exam_code: 'EX_IT6066_2026',
      title: 'Kiểm tra học phần: Phân tích thiết kế phần mềm',
      subject_id: 7,
      subject_code: 'IT6066',
      subject_name: 'Phân tích thiết kế phần mềm',
      duration_minutes: 60,
      total_questions: 30,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 12,
      medium_count: 12,
      hard_count: 6,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-07'
    },
    {
      id: 8,
      exam_code: 'EX_IT6071_2026',
      title: 'Kiểm tra học phần: Phát triển dự án công nghệ thông tin',
      subject_id: 8,
      subject_code: 'IT6071',
      subject_name: 'Phát triển dự án công nghệ thông tin',
      duration_minutes: 45,
      total_questions: 25,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 10,
      medium_count: 10,
      hard_count: 5,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-08'
    },
    {
      id: 9,
      exam_code: 'EX_IT6100_2026',
      title: 'Kiểm tra học phần: Thiết kế đồ hoạ 2D',
      subject_id: 9,
      subject_code: 'IT6100',
      subject_name: 'Thiết kế đồ hoạ 2D',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 8,
      medium_count: 8,
      hard_count: 4,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-09'
    },
    {
      id: 10,
      exam_code: 'EX_IT6039_2026',
      title: 'Kiểm tra học phần: Thiết kế Web',
      subject_id: 10,
      subject_code: 'IT6039',
      subject_name: 'Thiết kế Web',
      duration_minutes: 60,
      total_questions: 30,
      passing_score: 5.0,
      shuffle_questions: true,
      shuffle_answers: true,
      easy_count: 12,
      medium_count: 12,
      hard_count: 6,
      variants_count: 2,
      status: 'ACTIVE',
      created_at: '2026-11-10'
    }
  ],
  sessions: [
    {
      id: 1,
      session_code: 'BS6002_CA1',
      title: 'Kiểm tra học phần: Giải tích',
      subject_code: 'BS6002',
      subject_name: 'Giải tích',
      exam_date: '05/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 8,
      in_progress_count: 1,
      submitted_count: 1
    },
    {
      id: 2,
      session_code: 'BS6001_CA1',
      title: 'Kiểm tra học phần: Đại số tuyến tính',
      subject_code: 'BS6001',
      subject_name: 'Đại số tuyến tính',
      exam_date: '06/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 3,
      session_code: 'IT6016_CA1',
      title: 'Kiểm tra học phần: Kỹ thuật số',
      subject_code: 'IT6016',
      subject_name: 'Kỹ thuật số',
      exam_date: '07/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 4,
      session_code: 'BS6027_CA1',
      title: 'Kiểm tra học phần: Vật lý đại cương',
      subject_code: 'BS6027',
      subject_name: 'Vật lý đại cương',
      exam_date: '08/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 5,
      session_code: 'IT6035_CA1',
      title: 'Kiểm tra học phần: Toán rời rạc',
      subject_code: 'IT6035',
      subject_name: 'Toán rời rạc',
      exam_date: '09/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 6,
      session_code: 'IT6082_CA1',
      title: 'Kiểm tra học phần: Nhập môn công nghệ phần mềm',
      subject_code: 'IT6082',
      subject_name: 'Nhập môn công nghệ phần mềm',
      exam_date: '10/12/2026',
      time_range: '08:00 - 08:45',
      duration_minutes: 45,
      total_questions: 25,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 7,
      session_code: 'IT6066_CA1',
      title: 'Kiểm tra học phần: Phân tích thiết kế phần mềm',
      subject_code: 'IT6066',
      subject_name: 'Phân tích thiết kế phần mềm',
      exam_date: '11/12/2026',
      time_range: '09:00 - 10:00',
      duration_minutes: 60,
      total_questions: 30,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 8,
      session_code: 'IT6071_CA1',
      title: 'Kiểm tra học phần: Phát triển dự án công nghệ thông tin',
      subject_code: 'IT6071',
      subject_name: 'Phát triển dự án công nghệ thông tin',
      exam_date: '12/12/2026',
      time_range: '09:00 - 09:45',
      duration_minutes: 45,
      total_questions: 25,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 9,
      session_code: 'IT6100_CA1',
      title: 'Kiểm tra học phần: Thiết kế đồ hoạ 2D',
      subject_code: 'IT6100',
      subject_name: 'Thiết kế đồ hoạ 2D',
      exam_date: '13/12/2026',
      time_range: '09:00 - 09:45',
      duration_minutes: 45,
      total_questions: 20,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    },
    {
      id: 10,
      session_code: 'IT6039_CA1',
      title: 'Kiểm tra học phần: Thiết kế Web',
      subject_code: 'IT6039',
      subject_name: 'Thiết kế Web',
      exam_date: '14/12/2026',
      time_range: '09:00 - 10:00',
      duration_minutes: 60,
      total_questions: 30,
      passing_score: 5.0,
      status: 'OPEN',
      status_label: 'Đang mở / Đang thi',
      total_students: 40,
      in_progress_count: 0,
      submitted_count: 0
    }
  ],
  questions: [
    {
      id: 1,
      question_code: 'Q_BS6002_01',
      subject_id: 1,
      subject_code: 'BS6002',
      subject_name: 'Giải tích',
      content: 'Đạo hàm của hàm số f(x) = sin(2x) là gì?',
      difficulty_level: 'EASY',
      answers: [
        { id: 1, answer_text: '2cos(2x)', is_correct: true },
        { id: 2, answer_text: 'cos(2x)', is_correct: false },
        { id: 3, answer_text: '-2cos(2x)', is_correct: false },
        { id: 4, answer_text: '2sin(2x)', is_correct: false }
      ]
    },
    {
      id: 2,
      question_code: 'Q_BS6001_01',
      subject_id: 2,
      subject_code: 'BS6001',
      subject_name: 'Đại số tuyến tính',
      content: 'Định thức của ma trận đơn vị cấp n bằng bao nhiêu?',
      difficulty_level: 'EASY',
      answers: [
        { id: 5, answer_text: '1', is_correct: true },
        { id: 6, answer_text: '0', is_correct: false },
        { id: 7, answer_text: 'n', is_correct: false },
        { id: 8, answer_text: '-1', is_correct: false }
      ]
    },
    {
      id: 3,
      question_code: 'Q_IT6016_01',
      subject_id: 3,
      subject_code: 'IT6016',
      subject_name: 'Kỹ thuật số',
      content: 'Cổng logic nào cho đầu ra bằng 1 khi và chỉ khi tất cả các đầu vào đều bằng 1?',
      difficulty_level: 'EASY',
      answers: [
        { id: 9, answer_text: 'Cổng AND', is_correct: true },
        { id: 10, answer_text: 'Cổng OR', is_correct: false },
        { id: 11, answer_text: 'Cổng XOR', is_correct: false },
        { id: 12, answer_text: 'Cổng NOT', is_correct: false }
      ]
    },
    {
      id: 4,
      question_code: 'Q_BS6027_01',
      subject_id: 4,
      subject_code: 'BS6027',
      subject_name: 'Vật lý đại cương',
      content: 'Đơn vị đo cường độ dòng điện trong hệ SI là gì?',
      difficulty_level: 'EASY',
      answers: [
        { id: 13, answer_text: 'Ampe (A)', is_correct: true },
        { id: 14, answer_text: 'Vôn (V)', is_correct: false },
        { id: 15, answer_text: 'Ôm (Ω)', is_correct: false },
        { id: 16, answer_text: 'Oát (W)', is_correct: false }
      ]
    },
    {
      id: 5,
      question_code: 'Q_IT6035_01',
      subject_id: 5,
      subject_code: 'IT6035',
      subject_name: 'Toán rời rạc',
      content: 'Số tập con của một tập hợp có n phần tử là bao nhiêu?',
      difficulty_level: 'EASY',
      answers: [
        { id: 17, answer_text: '2^n', is_correct: true },
        { id: 18, answer_text: 'n^2', is_correct: false },
        { id: 19, answer_text: 'n!', is_correct: false },
        { id: 20, answer_text: '2n', is_correct: false }
      ]
    },
    {
      id: 6,
      question_code: 'Q_IT6082_01',
      subject_id: 6,
      subject_code: 'IT6082',
      subject_name: 'Nhập môn công nghệ phần mềm',
      content: 'Trong quy trình phát triển phần mềm, giai đoạn nào nhằm xác định các yêu cầu chức năng và phi chức năng từ khách hàng?',
      difficulty_level: 'MEDIUM',
      answers: [
        { id: 21, answer_text: 'Thu thập và phân tích yêu cầu (Requirements Engineering)', is_correct: true },
        { id: 22, answer_text: 'Bảo trì hệ thống', is_correct: false },
        { id: 23, answer_text: 'Đóng gói triển khai', is_correct: false },
        { id: 24, answer_text: 'Kiểm thử hộp đen', is_correct: false }
      ]
    },
    {
      id: 7,
      question_code: 'Q_IT6066_01',
      subject_id: 7,
      subject_code: 'IT6066',
      subject_name: 'Phân tích thiết kế phần mềm',
      content: 'Biểu đồ UML nào dùng để mô tả sự tương tác giữa các đối tượng theo trình tự thời gian?',
      difficulty_level: 'MEDIUM',
      answers: [
        { id: 25, answer_text: 'Biểu đồ tuần tự (Sequence Diagram)', is_correct: true },
        { id: 26, answer_text: 'Biểu đồ lớp (Class Diagram)', is_correct: false },
        { id: 27, answer_text: 'Biểu đồ triển khai (Deployment Diagram)', is_correct: false },
        { id: 28, answer_text: 'Biểu đồ thành phần (Component Diagram)', is_correct: false }
      ]
    },
    {
      id: 8,
      question_code: 'Q_IT6071_01',
      subject_id: 8,
      subject_code: 'IT6071',
      subject_name: 'Phát triển dự án công nghệ thông tin',
      content: 'Trong quản lý dự án CNTT theo Scrum, ai là người chịu trách nhiệm tối ưu hóa giá trị sản phẩm và quản lý Product Backlog?',
      difficulty_level: 'MEDIUM',
      answers: [
        { id: 29, answer_text: 'Product Owner', is_correct: true },
        { id: 30, answer_text: 'Database Administrator', is_correct: false },
        { id: 31, answer_text: 'System Tester', is_correct: false },
        { id: 32, answer_text: 'Network Engineer', is_correct: false }
      ]
    },
    {
      id: 9,
      question_code: 'Q_IT6100_01',
      subject_id: 9,
      subject_code: 'IT6100',
      subject_name: 'Thiết kế đồ hoạ 2D',
      content: 'Hệ màu nào thường được sử dụng cho thiết kế hiển thị trên màn hình kỹ thuật số?',
      difficulty_level: 'EASY',
      answers: [
        { id: 33, answer_text: 'RGB', is_correct: true },
        { id: 34, answer_text: 'CMYK', is_correct: false },
        { id: 35, answer_text: 'Pantone', is_correct: false },
        { id: 36, answer_text: 'Grayscale', is_correct: false }
      ]
    },
    {
      id: 10,
      question_code: 'Q_IT6039_01',
      subject_id: 10,
      subject_code: 'IT6039',
      subject_name: 'Thiết kế Web',
      content: 'Thẻ HTML nào được sử dụng để tạo siêu liên kết (hyperlink)?',
      difficulty_level: 'EASY',
      answers: [
        { id: 37, answer_text: '<a>', is_correct: true },
        { id: 38, answer_text: '<link>', is_correct: false },
        { id: 39, answer_text: '<href>', is_correct: false },
        { id: 40, answer_text: '<url>', is_correct: false }
      ]
    }
  ],
  attempts: [
    {
      id: 101,
      user_id: 3,
      session_id: 10,
      session_code: 'IT6039_CA1',
      exam_title: 'Kiểm tra học phần: Thiết kế Web',
      subject_name: 'Thiết kế Web',
      subject_code: 'IT6039',
      start_time: '2026-11-08T14:00:00Z',
      submit_time: '2026-11-08T14:45:00Z',
      total_score: 9.0,
      total_questions: 10,
      correct_count: 9,
      status: 'SUBMITTED',
      status_label: 'Đã hoàn thành',
      passed: true,
      violation_count: 0
    },
    {
      id: 102,
      user_id: 3,
      session_id: 6,
      session_code: 'IT6082_CA1',
      exam_title: 'Kiểm tra học phần: Nhập môn công nghệ phần mềm',
      subject_name: 'Nhập môn công nghệ phần mềm',
      subject_code: 'IT6082',
      start_time: '2026-11-01T08:30:00Z',
      submit_time: '2026-11-01T09:20:00Z',
      total_score: 8.5,
      total_questions: 10,
      correct_count: 8,
      status: 'SUBMITTED',
      status_label: 'Đã hoàn thành',
      passed: true,
      violation_count: 1
    }
  ],
  attemptDetails: {
    101: { 1: 1, 2: 5, 3: 9, 4: 13, 5: 17 },
    102: { 1: 1, 2: 5, 3: 9, 4: 13, 5: 18 }
  },
  proctoringLogs: [
    {
      id: 101,
      attempt_id: 1,
      student_code: 'SV2026001',
      full_name: 'Minh Nhật',
      violation_type: 'MULTIPLE_FACES',
      euclidean_distance: 0.68,
      evidence_image_path: '/uploads/evidence_two_faces_demo.jpg',
      timestamp: new Date().toISOString()
    }
  ],
  checkinRequests: [
    {
      id: 1,
      student_id: 2,
      student_code: '2024603201',
      full_name: 'Bùi Minh Nhật',
      session_code: 'BS6002_CA1',
      session_title: 'Kiểm tra học phần: Giải tích',
      snapshot_url: '/uploads/evidence_default.jpg',
      mic_ready: true,
      camera_ready: true,
      face_count: 1,
      euclidean_distance: 0.25,
      status: 'APPROVED',
      created_at: new Date().toISOString()
    }
  ],
  supportRequests: [
    {
      id: 1,
      student_code: '2024604243',
      full_name: 'Trần Văn Trung',
      session_code: 'EXAM203',
      category: 'REENTRY_REQUEST',
      message: 'Em bị rớt mạng chập chờn, xin thầy/cô hỗ trợ duyệt cho em tiếp tục làm bài thi.',
      status: 'PENDING',
      reply_message: null,
      created_at: new Date().toISOString()
    }
  ]
};

async function findStudentAndSession(studentCode, sessionCode) {
  try {
    const [userRows] = await pool.query(
      `SELECT u.*, r.role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.username = ? LIMIT 1`,
      [studentCode]
    );
    const [sessionRows] = await pool.query(
      `SELECT es.id AS session_id, es.session_code, es.start_time, es.end_time, es.is_active,
              e.id AS exam_id, e.title, e.duration_minutes, e.total_questions, e.passing_score,
              e.shuffle_questions, e.shuffle_answers,
              s.subject_code, s.subject_name
       FROM exam_sessions es
       JOIN exams e ON es.exam_id = e.id
       JOIN subjects s ON e.subject_id = s.id
       WHERE es.session_code = ? AND es.is_active = TRUE LIMIT 1`,
      [sessionCode]
    );
    return {
      user: userRows[0] || null,
      session: sessionRows[0] || null,
      dbConnected: true
    };
  } catch (err) {
    const user = fallbackStore.users.find(u => u.username.toUpperCase() === studentCode.toUpperCase()) || null;
    const session = fallbackStore.session.session_code.toUpperCase() === sessionCode.toUpperCase()
      ? {
          session_id: fallbackStore.session.id,
          ...fallbackStore.session
        }
      : null;
    return { user, session, dbConnected: false };
  }
}

module.exports = {
  pool,
  fallbackStore,
  findStudentAndSession
};
