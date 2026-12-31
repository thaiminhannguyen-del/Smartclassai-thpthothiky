-- Đợt 1 học tại nhà: tài khoản học sinh/giáo viên, bài học, bài tập, hỏi đáp, học bù.
-- Chỉ THÊM bảng mới; không sửa, không xóa dữ liệu cũ. (0006 dành cho nhánh AI an toàn.)
CREATE TABLE IF NOT EXISTS lms_users (
 id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('student','teacher')),
 code TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, student_id TEXT UNIQUE,
 pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
 fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lms_sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES lms_users(id), expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lms_sessions_user ON lms_sessions(user_id);
CREATE TABLE IF NOT EXISTS lms_lessons (
 id INTEGER PRIMARY KEY AUTOINCREMENT, class_date TEXT NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL,
 url TEXT NOT NULL DEFAULT '', sections_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lms_lessons_date ON lms_lessons(class_date);
CREATE TABLE IF NOT EXISTS lms_marks (
 lesson_id INTEGER NOT NULL, user_id TEXT NOT NULL, pos INTEGER NOT NULL,
 understood INTEGER NOT NULL CHECK(understood IN (0,1)), ts INTEGER NOT NULL, PRIMARY KEY(lesson_id,user_id,pos)
);
CREATE TABLE IF NOT EXISTS lms_notes (
 lesson_id INTEGER NOT NULL, user_id TEXT NOT NULL, note TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(lesson_id,user_id)
);
CREATE TABLE IF NOT EXISTS lms_assignments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, class_date TEXT NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL,
 instructions TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL, questions_json TEXT NOT NULL,
 essay INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lms_assignments_date ON lms_assignments(class_date);
-- submitted_at NULL = bản nháp
CREATE TABLE IF NOT EXISTS lms_submissions (
 assignment_id INTEGER NOT NULL, user_id TEXT NOT NULL, answers_json TEXT NOT NULL, essay TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL, submitted_at INTEGER, score INTEGER, PRIMARY KEY(assignment_id,user_id)
);
CREATE TABLE IF NOT EXISTS lms_asks (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
 visibility TEXT NOT NULL CHECK(visibility IN ('named','anon','private')), body TEXT NOT NULL, created_at INTEGER NOT NULL,
 reply TEXT, replied_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lms_asks_user ON lms_asks(user_id);
-- Hẹn gặp giáo viên và báo sai điểm danh
CREATE TABLE IF NOT EXISTS lms_requests (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('meet','attendance')),
 body TEXT NOT NULL, ref_date TEXT, created_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','accepted','rejected')), reply TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS lms_requests_user ON lms_requests(user_id);
CREATE TABLE IF NOT EXISTS lms_catchup (
 user_id TEXT NOT NULL, class_date TEXT NOT NULL, done_at INTEGER NOT NULL, PRIMARY KEY(user_id,class_date)
);
