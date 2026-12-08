import express from 'express';
import multer from 'multer';
import {
	CourseStudentTest,
	CourseStudentTestAnswer,
	CourseStudentTestDetails,
	CourseStudentTestEnd,
	CloneTest,
	CreateAnswerQuestionTest,
	CreateQuestionTest,
	CreateTest,
	DeleteQuestionTest,
	DeleteQuestionsByTest,
	ImportQuestionsFromCSV,
	ImportQuestionsFromExcel,
	LinkTestToCourse,
	ListAnswerQuestion,
	ListAllTestsByStudent,
	ListQuestionTypes,
	ListQuestionsByTest,
	ListTest,
	ListTestCourse,
	ListTestCourses,
	ReportListTests,
	ReportTestAttemptAnswers,
	ReportTestAttemptDetail,
	ReportTestAttemptQuestions,
	ReportTestCorrectAnswers,
	ReportTestQuestions,
	ReportTestResults,
	ReportTestMonitoringAttempts,
	ReportTestMonitoringAttemptDetail,
	ReactivateCourseStudentTest,
	TestCourseDetail,
	UnlinkTestFromCourse,
	UpdateAnswerQuestionTest,
	UpdateQuestionTest,
	UpdateQuestionType,
	UpdateTest,
	UpdateTestQuestionType,
	UpdateCourseStudentTestScore,
} from '../controller/test.js';
import convertTypes from '../middleware/convertTypes.js';
import { requireSuperuser } from '../middleware/requireSuperuser.js';
import { authenticateJWT } from '../controller/authentication.js';

// Configure multer for file uploads (Excel)
const storage = multer.memoryStorage();
const upload = multer({
	storage: storage,
	fileFilter: (req, file, cb) => {
		if (
			file.mimetype ===
				'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
			file.originalname.toLowerCase().endsWith('.xlsx')
		) {
			cb(null, true);
		} else {
			cb(new Error('Only .xlsx Excel files are allowed'), false);
		}
	},
	limits: {
		fileSize: 10 * 1024 * 1024, // 10MB limit
	},
});

// Configure multer for CSV uploads
const isCsvFile = (file) => {
	const byExt = file.originalname.toLowerCase().endsWith('.csv');
	const byMime = [
		'text/csv',
		'application/csv',
		'text/plain',
		'application/vnd.ms-excel',
		'application/octet-stream',
	].includes(file.mimetype);
	return byExt || byMime;
};

const uploadCSV = multer({
	storage: storage,
	fileFilter: (req, file, cb) => {
		if (isCsvFile(file)) {
			cb(null, true);
		} else {
			cb(new Error('Only CSV files are allowed'), false);
		}
	},
	limits: {
		fileSize: 10 * 1024 * 1024, // 10MB limit
	},
});

const router = express.Router();

// -----------------------------------------------------------------------------
// Reportes de examen (solo lectura) — /api/test/reports
// Se registran primero: el prefijo /reports no colisiona con /test/:test_id,
// /answers/:id ni /student/:student_id, pero se documenta el orden.
// Contrato completo en CONTRACTS.md.
// -----------------------------------------------------------------------------
router.get('/reports/tests', authenticateJWT, ReportListTests);
router.get(
	'/reports/tests/:test_id/questions',
	authenticateJWT,
	ReportTestQuestions,
);
router.get(
	'/reports/tests/:test_id/correct-answers',
	authenticateJWT,
	ReportTestCorrectAnswers,
);
router.get(
	'/reports/tests/:test_id/results',
	authenticateJWT,
	ReportTestResults,
);
router.get(
	'/reports/tests/:test_id/monitoring/attempts',
	authenticateJWT,
	requireSuperuser,
	ReportTestMonitoringAttempts,
);
router.get(
	'/reports/tests/:test_id/monitoring/attempts/:course_student_test_id',
	authenticateJWT,
	requireSuperuser,
	ReportTestMonitoringAttemptDetail,
);
router.get(
	'/reports/tests/:test_id/attempts/:course_student_test_id',
	authenticateJWT,
	ReportTestAttemptDetail,
);
router.get(
	'/reports/tests/:test_id/attempts/:course_student_test_id/answers',
	authenticateJWT,
	ReportTestAttemptAnswers,
);
router.get(
	'/reports/tests/:test_id/attempts/:course_student_test_id/questions',
	authenticateJWT,
	ReportTestAttemptQuestions,
);

router.get('/', authenticateJWT, ListTest);
router.post(
	'/tests/:course_id/link',
	upload.none(),
	authenticateJWT,
	convertTypes,
	LinkTestToCourse,
);
router.delete(
	'/tests/:course_id/link/:test_id',
	authenticateJWT,
	UnlinkTestFromCourse,
);
router.get('/test/:test_id/courses', authenticateJWT, ListTestCourses);
router.post(
	'/clone/:test_id',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CloneTest,
);
router.get('/tests/:course_id', authenticateJWT, ListTestCourse);
router.get('/test/:test_id', authenticateJWT, TestCourseDetail);
router.get(
	'/questions/by-test/:test_id',
	authenticateJWT,
	ListQuestionsByTest,
);
router.delete(
	'/questions/by-test/:test_id',
	authenticateJWT,
	DeleteQuestionsByTest,
);
router.delete('/questions/:question_id', authenticateJWT, DeleteQuestionTest);
router.get('/questionTypes', authenticateJWT, ListQuestionTypes);
router.get('/answers/:id', authenticateJWT, ListAnswerQuestion);
router.get(
	'/student/:student_id',
	authenticateJWT,
	ListAllTestsByStudent,
);
router.put(
	'/questionTypes',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateQuestionType,
);
router.post(
	'/test',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CreateTest,
);
router.put(
	'/test',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateTest,
);
router.post(
	'/questionTest',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CreateQuestionTest,
);
router.put(
	'/questionTest',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateQuestionTest,
);
router.post(
	'/answerQuestionTest',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CreateAnswerQuestionTest,
);

router.put(
	'/answerQuestionTest/:question_id',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateAnswerQuestionTest,
);

router.put(
	'/testQuestionTypes',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateTestQuestionType,
);

router.get('/courseStudentTest/:id', CourseStudentTestDetails);
// Reabrir un intento ya presentado y evaluado (solo administradores).
router.post(
	'/courseStudentTest/:course_student_test_id/reactivate',
	authenticateJWT,
	requireSuperuser,
	ReactivateCourseStudentTest,
);
router.post(
	'/courseStudentTest/:course_student_id',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CourseStudentTest,
);

router.post(
	'/courseStudentTestAnswer',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CourseStudentTestAnswer,
);

router.post(
	'/courseStudentTestEnd',
	upload.none(),
	authenticateJWT,
	convertTypes,
	CourseStudentTestEnd,
);

router.put(
	'/updateCourseStudentTestScore',
	upload.none(),
	authenticateJWT,
	convertTypes,
	UpdateCourseStudentTestScore,
);

// Excel import route
router.post(
	'/import-excel/:test_id',
	upload.single('excel_file'),
	authenticateJWT,
	ImportQuestionsFromExcel,
);

// CSV import route
router.post(
	'/import-csv',
	uploadCSV.single('csv_file'),
	authenticateJWT,
	ImportQuestionsFromCSV,
);

export default router;
