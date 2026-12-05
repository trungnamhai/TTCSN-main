-- ExamGuard Full Schema & Seed Data (10 môn học mới)
CREATE DATABASE IF NOT EXISTS `db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `db`;

-- 1. Bảng vai trò
CREATE TABLE IF NOT EXISTS `roles` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `role_name` VARCHAR(50) NOT NULL UNIQUE
) ENGINE=InnoDB;

-- 2. Bảng người dùng (Giáo viên & Sinh viên)
CREATE TABLE IF NOT EXISTS `users` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `role_id` INT NOT NULL,
  `username` VARCHAR(100) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NULL,
  `full_name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(150) NULL UNIQUE,
  `profile_image_url` VARCHAR(255) NULL,
  `face_embedding` TEXT NULL,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_users_role` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`)
) ENGINE=InnoDB;

-- 3. Bảng môn học
CREATE TABLE IF NOT EXISTS `subjects` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `subject_code` VARCHAR(50) NOT NULL UNIQUE,
  `subject_name` VARCHAR(200) NOT NULL,
  `description` TEXT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 4. Bảng đề thi
CREATE TABLE IF NOT EXISTS `exams` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `subject_id` INT NOT NULL,
  `exam_code` VARCHAR(50) NULL,
  `title` VARCHAR(255) NOT NULL,
  `duration_minutes` INT NOT NULL DEFAULT 30,
  `total_questions` INT NOT NULL DEFAULT 20,
  `passing_score` DECIMAL(4,2) NOT NULL DEFAULT 5.00,
  `shuffle_questions` BOOLEAN NOT NULL DEFAULT TRUE,
  `shuffle_answers` BOOLEAN NOT NULL DEFAULT TRUE,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_exams_subject` FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 5. Bảng ca thi
CREATE TABLE IF NOT EXISTS `exam_sessions` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `exam_id` INT NOT NULL,
  `session_code` VARCHAR(50) NOT NULL UNIQUE,
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_sessions_exam` FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 6. Bảng câu hỏi
CREATE TABLE IF NOT EXISTS `questions` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `subject_id` INT NULL,
  `content` TEXT NOT NULL,
  `question_type` VARCHAR(50) NOT NULL DEFAULT 'MULTIPLE_CHOICE',
  `difficulty_level` VARCHAR(20) NOT NULL DEFAULT 'MEDIUM',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_questions_subject` FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 7. Bảng đáp án
CREATE TABLE IF NOT EXISTS `answers` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `question_id` INT NOT NULL,
  `answer_text` TEXT NOT NULL,
  `is_correct` BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT `fk_answers_question` FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 8. Bảng lượt làm bài thi
CREATE TABLE IF NOT EXISTS `exam_attempts` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `user_id` INT NOT NULL,
  `session_id` INT NOT NULL,
  `start_time` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `submit_time` DATETIME NULL,
  `total_score` DECIMAL(5,2) NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'IN_PROGRESS',
  UNIQUE KEY `uq_user_session` (`user_id`, `session_id`),
  CONSTRAINT `fk_attempts_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_attempts_session` FOREIGN KEY (`session_id`) REFERENCES `exam_sessions`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 9. Bảng chi tiết bài làm
CREATE TABLE IF NOT EXISTS `attempt_details` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `attempt_id` INT NOT NULL,
  `question_id` INT NOT NULL,
  `selected_answer_id` INT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_attempt_question` (`attempt_id`, `question_id`),
  CONSTRAINT `fk_details_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_details_question` FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_details_answer` FOREIGN KEY (`selected_answer_id`) REFERENCES `answers`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 10. Bảng nhật ký giám sát gian lận
CREATE TABLE IF NOT EXISTS `proctoring_logs` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `attempt_id` INT NOT NULL,
  `violation_type` VARCHAR(100) NOT NULL,
  `euclidean_distance` DOUBLE NULL,
  `evidence_image_path` VARCHAR(255) NULL,
  `timestamp` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_logs_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- =========================================================
-- XÓA DỮ LIỆU MÔN HỌC / BÀI THI / CA THI CŨ
-- =========================================================
SET FOREIGN_KEY_CHECKS = 0;
TRUNCATE TABLE `proctoring_logs`;
TRUNCATE TABLE `attempt_details`;
TRUNCATE TABLE `exam_attempts`;
TRUNCATE TABLE `answers`;
TRUNCATE TABLE `questions`;
TRUNCATE TABLE `exam_sessions`;
TRUNCATE TABLE `exams`;
TRUNCATE TABLE `subjects`;
TRUNCATE TABLE `users`;
SET FOREIGN_KEY_CHECKS = 1;

-- =========================================================
-- VAI TRÒ & TÀI KHOẢN MẪU
-- =========================================================
INSERT INTO `roles` (`role_name`) VALUES
  ('ADMIN'),
  ('TEACHER'),
  ('STUDENT')
ON DUPLICATE KEY UPDATE `role_name` = VALUES(`role_name`);

-- 1 tài khoản Giảng viên duy nhất (mật khẩu: 123456789)
INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT 'ThsPhamTheAnh', '$2b$10$BRUqTBXGUTAhG9Y7DkEyJ.tDSxwsMCnmVc6bvYDU0HujeJH808Sdq', r.id, 'ThS. Phạm Thế Anh', 'thphamtheanh@examguard.edu.vn'
FROM `roles` r WHERE r.role_name = 'TEACHER'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT '2024603201', '123456789', r.id, 'Bùi Minh Nhật', 'nhatbm.2024603201@haui.edu.vn'
FROM `roles` r WHERE r.role_name = 'STUDENT'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT '2024604243', '123456789', r.id, 'Trần Văn Trung', 'trungtv.2024604243@haui.edu.vn'
FROM `roles` r WHERE r.role_name = 'STUDENT'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT '2024604304', '123456789', r.id, 'Trần Hoàng Nam', 'namth.2024604304@haui.edu.vn'
FROM `roles` r WHERE r.role_name = 'STUDENT'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT '2024603775', '123456789', r.id, 'Trịnh Đình Mạnh', 'manhtd.2024603775@haui.edu.vn'
FROM `roles` r WHERE r.role_name = 'STUDENT'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

INSERT INTO `users` (`username`, `password_hash`, `role_id`, `full_name`, `email`)
SELECT '2024603200', '123456789', r.id, 'Nhữ Quốc Trường', 'truongnq.2024603200@haui.edu.vn'
FROM `roles` r WHERE r.role_name = 'STUDENT'
ON DUPLICATE KEY UPDATE `full_name` = VALUES(`full_name`);

-- =========================================================
-- 10 MÔN HỌC MỚI
-- =========================================================
INSERT INTO `subjects` (`id`, `subject_code`, `subject_name`, `description`) VALUES
  (1, 'BS6002', 'Giải tích', '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 1'),
  (2, 'BS6001', 'Đại số tuyến tính', '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 2'),
  (3, 'IT6016', 'Kỹ thuật số', '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 2'),
  (4, 'BS6027', 'Vật lý đại cương', '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 2'),
  (5, 'IT6035', 'Toán rời rạc', '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 3'),
  (6, 'IT6082', 'Nhập môn công nghệ phần mềm', '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 4'),
  (7, 'IT6066', 'Phân tích thiết kế phần mềm', '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 4'),
  (8, 'IT6071', 'Phát triển dự án công nghệ thông tin', '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 5'),
  (9, 'IT6100', 'Thiết kế đồ hoạ 2D', '3.0 tín chỉ (2.00 LT, 1.00 TH) - Học kỳ 5'),
  (10, 'IT6039', 'Thiết kế Web', '3.0 tín chỉ (3.00 LT, 0.00 TH) - Học kỳ 5');

-- =========================================================
-- 10 ĐỀ THI TƯƠNG ỨNG
-- =========================================================
INSERT INTO `exams` (`id`, `subject_id`, `exam_code`, `title`, `duration_minutes`, `total_questions`, `passing_score`, `shuffle_questions`, `shuffle_answers`) VALUES
  (1, 1, 'EX_BS6002_2026', 'Kiểm tra học phần: Giải tích', 45, 20, 5.00, TRUE, TRUE),
  (2, 2, 'EX_BS6001_2026', 'Kiểm tra học phần: Đại số tuyến tính', 45, 20, 5.00, TRUE, TRUE),
  (3, 3, 'EX_IT6016_2026', 'Kiểm tra học phần: Kỹ thuật số', 45, 20, 5.00, TRUE, TRUE),
  (4, 4, 'EX_BS6027_2026', 'Kiểm tra học phần: Vật lý đại cương', 45, 20, 5.00, TRUE, TRUE),
  (5, 5, 'EX_IT6035_2026', 'Kiểm tra học phần: Toán rời rạc', 45, 20, 5.00, TRUE, TRUE),
  (6, 6, 'EX_IT6082_2026', 'Kiểm tra học phần: Nhập môn công nghệ phần mềm', 45, 25, 5.00, TRUE, TRUE),
  (7, 7, 'EX_IT6066_2026', 'Kiểm tra học phần: Phân tích thiết kế phần mềm', 60, 30, 5.00, TRUE, TRUE),
  (8, 8, 'EX_IT6071_2026', 'Kiểm tra học phần: Phát triển dự án công nghệ thông tin', 45, 25, 5.00, TRUE, TRUE),
  (9, 9, 'EX_IT6100_2026', 'Kiểm tra học phần: Thiết kế đồ hoạ 2D', 45, 20, 5.00, TRUE, TRUE),
  (10, 10, 'EX_IT6039_2026', 'Kiểm tra học phần: Thiết kế Web', 60, 30, 5.00, TRUE, TRUE);

-- =========================================================
-- 10 CA THI TƯƠNG ỨNG
-- =========================================================
INSERT INTO `exam_sessions` (`id`, `exam_id`, `session_code`, `start_time`, `end_time`, `is_active`) VALUES
  (1, 1, 'BS6002_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (2, 2, 'BS6001_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (3, 3, 'IT6016_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (4, 4, 'BS6027_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (5, 5, 'IT6035_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (6, 6, 'IT6082_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (7, 7, 'IT6066_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (8, 8, 'IT6071_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (9, 9, 'IT6100_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE),
  (10, 10, 'IT6039_CA1', NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), FALSE);

-- =========================================================
-- CÂU HỎI & ĐÁP ÁN MẪU CHO CÁC MÔN
-- =========================================================
INSERT INTO `questions` (`id`, `subject_id`, `content`, `question_type`, `difficulty_level`) VALUES
  (1, 1, 'Đạo hàm của hàm số f(x) = sin(2x) là gì?', 'MULTIPLE_CHOICE', 'EASY'),
  (2, 2, 'Định thức của ma trận đơn vị cấp n bằng bao nhiêu?', 'MULTIPLE_CHOICE', 'EASY'),
  (3, 3, 'Cổng logic nào cho đầu ra bằng 1 khi và chỉ khi tất cả các đầu vào đều bằng 1?', 'MULTIPLE_CHOICE', 'EASY'),
  (4, 4, 'Đơn vị đo cường độ dòng điện trong hệ SI là gì?', 'MULTIPLE_CHOICE', 'EASY'),
  (5, 5, 'Số tập con của một tập hợp có n phần tử là bao nhiêu?', 'MULTIPLE_CHOICE', 'EASY'),
  (6, 6, 'Trong quy trình phát triển phần mềm, giai đoạn nào nhằm xác định các yêu cầu chức năng và phi chức năng từ khách hàng?', 'MULTIPLE_CHOICE', 'MEDIUM'),
  (7, 7, 'Biểu đồ UML nào dùng để mô tả sự tương tác giữa các đối tượng theo trình tự thời gian?', 'MULTIPLE_CHOICE', 'MEDIUM'),
  (8, 8, 'Trong quản lý dự án CNTT theo Scrum, ai là người chịu trách nhiệm tối ưu hóa giá trị sản phẩm và quản lý Product Backlog?', 'MULTIPLE_CHOICE', 'MEDIUM'),
  (9, 9, 'Hệ màu nào thường được sử dụng cho thiết kế hiển thị trên màn hình kỹ thuật số?', 'MULTIPLE_CHOICE', 'EASY'),
  (10, 10, 'Thẻ HTML nào được sử dụng để tạo siêu liên kết (hyperlink)?', 'MULTIPLE_CHOICE', 'EASY');

INSERT INTO `answers` (`question_id`, `answer_text`, `is_correct`) VALUES
  (1, '2cos(2x)', TRUE),
  (1, 'cos(2x)', FALSE),
  (1, '-2cos(2x)', FALSE),
  (1, '2sin(2x)', FALSE),

  (2, '1', TRUE),
  (2, '0', FALSE),
  (2, 'n', FALSE),
  (2, '-1', FALSE),

  (3, 'Cổng AND', TRUE),
  (3, 'Cổng OR', FALSE),
  (3, 'Cổng XOR', FALSE),
  (3, 'Cổng NOT', FALSE),

  (4, 'Ampe (A)', TRUE),
  (4, 'Vôn (V)', FALSE),
  (4, 'Ôm (Ω)', FALSE),
  (4, 'Oát (W)', FALSE),

  (5, '2^n', TRUE),
  (5, 'n^2', FALSE),
  (5, 'n!', FALSE),
  (5, '2n', FALSE),

  (6, 'Thu thập và phân tích yêu cầu (Requirements Engineering)', TRUE),
  (6, 'Bảo trì hệ thống', FALSE),
  (6, 'Đóng gói triển khai', FALSE),
  (6, 'Kiểm thử hộp đen', FALSE),

  (7, 'Biểu đồ tuần tự (Sequence Diagram)', TRUE),
  (7, 'Biểu đồ lớp (Class Diagram)', FALSE),
  (7, 'Biểu đồ triển khai (Deployment Diagram)', FALSE),
  (7, 'Biểu đồ thành phần (Component Diagram)', FALSE),

  (8, 'Product Owner', TRUE),
  (8, 'Database Administrator', FALSE),
  (8, 'System Tester', FALSE),
  (8, 'Network Engineer', FALSE),

  (9, 'RGB', TRUE),
  (9, 'CMYK', FALSE),
  (9, 'Pantone', FALSE),
  (9, 'Grayscale', FALSE),

  (10, '<a>', TRUE),
  (10, '<link>', FALSE),
  (10, '<href>', FALSE),
  (10, '<url>', FALSE);
