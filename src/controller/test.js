import moment from 'moment';
import readXlsxFile from 'read-excel-file/node';
import { parse as parseCsvSync } from 'csv-parse/sync';
import {
	assertAnyLinkedCourseActive,
	cloneTest,
	createAnswerQuestionTest,
	createCourseStudentTest,
	createCourseStudentTestAnswer,
	createCourseStudentTestQuestion,
	createQuestionTest,
	createTest,
	createTestQuestionType,
	deleteQuestionById,
	deleteQuestionsByTestId,
	getActiveTestByCourse,
	getAllCourseStudentTestAnswer,
	getAllCourseStudentTestByStudentId,
	getAllTest,
	getAllTestCourse,
	getAnswerQuestion,
	getCourseStudentTest,
	getCourseStudentTestAnswerByQuestion,
	getCourseStudentTestById,
	getCoursesByTest,
	getQuestionById,
	getQuestionTest,
	getQuestionTypes,
	getTestActivationConflicts,
	getTestById,
	getTotalScore,
	linkTestsToCourse,
	resolveCourseStudentTest,
	resolveCourseStudentTestAnswer,
	reactivateCourseStudentTest,
	unlinkTestFromCourse,
	updateAnswerQuestionTest,
	updateCourseStudentTestAnswer,
	updateQuestionTest,
	updateQuestionType,
	updateTest,
	updateTestQuestionType,
} from '../database/repositories/test.js';
import { assertCourseIsActive } from '../database/repositories/course.js';
import { assertStudentRoleActiveById } from '../database/repositories/user.js';
import { cloneTestSchema } from '../database/imput_validation/test.js';
import {
	cleanString,
	getRandomSubset,
	redondear,
} from './utilities.js';
import { getCourseStudentById } from '../database/repositories/course.js';
import {
	getTestAttemptAnswers,
	getTestAttemptDetail,
	getTestAttemptQuestions,
	getTestCorrectAnswers,
	getTestQuestionSheet,
	getTestMonitoringAttempts,
	getTestResults,
	getTestSummaries,
} from '../database/repositories/testReport.js';

const normalizeImportHeaders = (headers) =>
	headers.map((header) => String(header ?? '').trim());

const rowsToImportObjects = (rows) => {
	const headers = normalizeImportHeaders(rows[0]);
	return rows.slice(1).map((row) => {
		const obj = {};
		headers.forEach((header, index) => {
			obj[header] = row[index];
		});
		return obj;
	});
};

const parseImportRows = async (buffer, format) => {
	let rawRows;
	if (format === 'csv') {
		rawRows = parseCsvSync(buffer, {
			bom: true,
			skip_empty_lines: true,
			relax_column_count: true,
			trim: true,
		});
	} else {
		rawRows = await readXlsxFile(buffer);
	}

	if (!Array.isArray(rawRows) || rawRows.length === 0) {
		throw new Error('El archivo está vacío o no tiene filas');
	}
	return rowsToImportObjects(rawRows);
};

const isCorrectValue = (value) =>
	value === true ||
	value === 1 ||
	value === 'true' ||
	value === '1' ||
	value === 'yes' ||
	value === 'si' ||
	value === 'sí' ||
	value === 'verdadero' ||
	value === 'correcto';

const ANSWER_KEY_RE = /^Respuesta(\d+)$/;

const normalizeCorrectIndex = (value) => {
	if (value === undefined || value === null || value === '') {
		return null;
	}
	const normalized = String(value).trim().toLowerCase();
	if (/^[a-z]$/.test(normalized)) {
		return normalized.charCodeAt(0) - 96;
	}
	const number = parseInt(normalized, 10);
	return Number.isNaN(number) ? null : number;
};

const parseQuestionRow = (row) => {
	// Plantilla en español (frontend): Pregunta + RespuestaN + RespuestaCorrecta
	if ('Pregunta' in row) {
		const answers = Object.keys(row)
			.filter((key) => ANSWER_KEY_RE.test(key))
			.sort(
				(a, b) =>
					parseInt(a.match(ANSWER_KEY_RE)[1], 10) -
					parseInt(b.match(ANSWER_KEY_RE)[1], 10),
			)
			.map((key) => row[key])
			.filter(
				(value) =>
					value !== undefined &&
					value !== null &&
					String(value).trim() !== '',
			)
			.map((value) => String(value).trim());

		const correctIndex = normalizeCorrectIndex(row.RespuestaCorrecta);

		return {
			header: row.Pregunta,
			answers: answers.map((value, index) => ({
				value,
				is_correct: correctIndex !== null && index + 1 === correctIndex,
			})),
		};
	}

	// Plantilla en inglés (legado): header + answer_N + answer_N_correct
	if ('header' in row) {
		const answers = [];
		for (let i = 1; i <= 5; i++) {
			const value = row[`answer_${i}`];
			if (
				value !== undefined &&
				value !== null &&
				String(value).trim() !== ''
			) {
				answers.push({
					value: String(value).trim(),
					is_correct: isCorrectValue(row[`answer_${i}_correct`]),
				});
			}
		}
		return { header: row.header, answers };
	}

	return null;
};

const processImportedRows = async (rows, metadata) => {
	const test_id = parseInt(metadata.test_id);

	try {
		await getTestById(test_id);
	} catch {
		throw new Error('Test not found');
	}

	let questionsImported = 0;
	let answersImported = 0;
	let skippedRows = 0;

	for (const row of rows) {
		try {
			const parsed = parseQuestionRow(row);
			if (!parsed) {
				continue;
			}

			const usesSpanish = 'Pregunta' in row;

			let question_type_id = parseInt(
				usesSpanish
					? metadata.question_type_id
					: row.question_type_id,
			);
			const test_question_type_id = parseInt(
				usesSpanish
					? metadata.test_question_type_id
					: row.test_question_type_id,
			);

			// El curso ya no se toma de la fila ni del body: la autoría se
			// resuelve con el curso dueño del examen dentro del repositorio.
			if (!test_question_type_id) {
				console.warn('Skipping row with missing metadata:', row);
				skippedRows++;
				continue;
			}

			if (!question_type_id) {
				if (!usesSpanish) {
					console.warn(
						'Skipping row with missing question_type_id:',
						row,
					);
					skippedRows++;
					continue;
				}
				question_type_id = 1; // selección única por defecto
			}

			if (!parsed.header || String(parsed.header).trim() === '') {
				console.warn('Skipping row with empty question:', row);
				skippedRows++;
				continue;
			}

			const question = await createQuestionTest({
				test_id,
				question_type_id,
				test_question_type_id,
				header: parsed.header.toString().trim(),
			});

			questionsImported++;

			for (const answer of parsed.answers) {
				await createAnswerQuestionTest({
					test_id,
					question_id: question.id,
					value: answer.value,
					is_correct: answer.is_correct,
				});
				answersImported++;
			}
		} catch (rowError) {
			console.error(
				'Error processing row:',
				rowError.message,
				'Row data:',
				row,
			);
			skippedRows++;
		}
	}

	return { questionsImported, answersImported, skippedRows };
};

const importMetadataFromRequest = (req, test_id) => ({
	test_id,
	question_type_id: req.body.question_type_id,
	test_question_type_id: req.body.test_question_type_id,
});

export const ImportQuestionsFromCSV = async (req, res) => {
	try {
		const test_id = parseInt(req.query.test_id);
		if (!test_id || isNaN(test_id)) {
			return res.status(400).json({
				error:
					'test_id query parameter is required and must be a valid number',
			});
		}

		if (!req.file) {
			return res.status(400).json({ error: 'No file uploaded' });
		}

		const rows = await parseImportRows(req.file.buffer, 'csv');
		const result = await processImportedRows(
			rows,
			importMetadataFromRequest(req, test_id),
		);

		res.status(201).json({
			message: 'CSV import completed',
			...result,
		});
	} catch (error) {
		console.error('Error importing from CSV:', error.message);
		res.status(500).json({
			error: 'Internal Server Error',
			message: error.message,
		});
	}
};

export const ImportQuestionsFromExcel = async (req, res) => {
	try {
		const test_id = parseInt(req.params.test_id);
		if (!test_id || isNaN(test_id)) {
			return res.status(400).json({
				error: 'test_id parameter is required and must be a valid number',
			});
		}

		if (!req.file) {
			return res.status(400).send('No file uploaded');
		}

		const rows = await parseImportRows(req.file.buffer, 'excel');
		const result = await processImportedRows(
			rows,
			importMetadataFromRequest(req, test_id),
		);

		res.status(201).json({
			message: 'Excel import completed',
			...result,
		});
	} catch (error) {
		console.error('Error importing from Excel:', error.message);
		res.status(500).json({
			error: 'Internal Server Error',
			message: error.message,
		});
	}
};

export const ListTest = async (req, res) => {
	try {
		const test = await getAllTest();
		res.send(test);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const ListTestCourse = async (req, res) => {
	try {
		const filters = {
			course_id: req.params.course_id,
		};
		const tests = await getAllTestCourse(filters);
		res.send(tests);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const TestCourseDetail = async (req, res) => {
	const test_id = parseInt(req.params.test_id);
	try {
		if (test_id > 0) {
			const test = await getTestById(test_id);
			res.send(test);
		} else {
			res.status(500).send('Internal Server Error Test_not_fund');
		}
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const ListQuestionsByTest = async (req, res) => {
	try {
		const { test_id } = req.params;
		const { question_type_id, test_question_type_id, status } =
			req.query;

		if (!test_id || isNaN(test_id)) {
			return res
				.status(400)
				.json({ error: 'Parámetro test_id inválido' });
		}

		const filters = {
			test_id: parseInt(test_id),
		};

		if (question_type_id && !isNaN(question_type_id)) {
			filters.question_type_id = parseInt(question_type_id);
		}

		if (test_question_type_id && !isNaN(test_question_type_id)) {
			filters.test_question_type_id = parseInt(test_question_type_id);
		}

		if (typeof status !== 'undefined') {
			filters.status = status === 'true';
		}

		const questions = await getQuestionTest(filters);
		res.status(200).json(questions);
	} catch (error) {
		console.error('Error al obtener preguntas del test:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ListQuestionTypes = async (req, res) => {
	try {
		const questionTypes = await getQuestionTypes();
		res.send(questionTypes);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const UpdateQuestionType = async (req, res) => {
	try {
		const data = req.body;
		const { id, value } = data;
		const editedQuestionSubject = await updateQuestionType({
			id,
			value,
		});
		res.status(201).send(editedQuestionSubject);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};
export const CreateTest = async (req, res) => {
	try {
		const data = req.body;
		const { course_id, duration, min_score, course_ids } = data;

		let extraCourseIds = [];
		if (typeof course_ids !== 'undefined') {
			if (!Array.isArray(course_ids) || course_ids.length === 0) {
				return res.status(400).json({
					message: 'course_ids debe ser un arreglo de ids',
				});
			}
			extraCourseIds = course_ids.map(Number);
			if (
				extraCourseIds.some(
					(id) => !Number.isInteger(id) || id <= 0,
				)
			) {
				return res.status(400).json({
					message: 'course_ids contiene ids inválidos',
				});
			}
		}

		await assertCourseIsActive(course_id);
		const testCreate = await createTest({
			course_id,
			duration,
			min_score,
			course_ids: extraCourseIds,
		});
		const newTest = await getTestById({ id: testCreate.id });
		res.status(201).send(newTest);
	} catch (error) {
		console.log(error);
		if (error.status) {
			return res.status(error.status).json({ message: error.message });
		}
		res.status(500).send('Internal Server Error');
	}
};
export const UpdateTest = async (req, res) => {
	try {
		const data = req.body;
		const { id, duration, min_score, status } = data;

		const currentTest = await assertAnyLinkedCourseActive(id);
		if (status === true && !currentTest.status) {
			// Solo se valida el paso de inactivo a activo: si el examen ya estaba
			// activo, un conflicto preexistente no debe bloquear su edición.
			const conflicts = await getTestActivationConflicts(id);
			if (conflicts.length > 0) {
				return res.status(409).json({
					message:
						'No se puede activar el examen: algún curso vinculado ya tiene otro examen activo',
					conflicts,
				});
			}
		}

		await updateTest({
			id,
			duration,
			min_score,
			status,
		});
		const newTest = await getTestById({ id });
		res.status(201).send(newTest);
	} catch (error) {
		console.log(error);
		if (error.status) {
			return res.status(error.status).json({ message: error.message });
		}
		res.status(500).send('Internal Server Error');
	}
};
const respondTestError = (res, error, context) => {
	console.error(context, error);
	if (error.status) {
		const payload = { message: error.message };
		if (error.conflicts) {
			payload.conflicts = error.conflicts;
		}
		return res.status(error.status).json(payload);
	}
	return res.status(500).json({ message: 'Error interno del servidor' });
};

export const LinkTestToCourse = async (req, res) => {
	try {
		const course_id = parseInt(req.params.course_id);
		if (!course_id || isNaN(course_id)) {
			return res
				.status(400)
				.json({ message: 'Parámetro course_id inválido' });
		}

		const body = req.body ?? {};
		const raw =
			typeof body.test_ids !== 'undefined'
				? body.test_ids
				: typeof body.test_id !== 'undefined'
					? [body.test_id]
					: undefined;
		if (typeof raw === 'undefined') {
			return res
				.status(400)
				.json({ message: 'Debes enviar test_ids o test_id' });
		}

		const list = Array.isArray(raw) ? raw : [raw];
		const testIds = list.map(Number);
		if (
			testIds.length === 0 ||
			testIds.length !== list.length ||
			testIds.some((id) => !Number.isInteger(id) || id <= 0)
		) {
			return res
				.status(400)
				.json({ message: 'test_ids contiene ids inválidos' });
		}

		const { linked, skipped } = await linkTestsToCourse(
			course_id,
			testIds,
		);
		const tests = await getAllTestCourse({ course_id });
		res.status(200).json({ course_id, linked, skipped, tests });
	} catch (error) {
		return respondTestError(res, error, 'Error al vincular exámenes:');
	}
};

export const UnlinkTestFromCourse = async (req, res) => {
	try {
		const course_id = parseInt(req.params.course_id);
		const test_id = parseInt(req.params.test_id);
		if (!course_id || isNaN(course_id)) {
			return res
				.status(400)
				.json({ message: 'Parámetro course_id inválido' });
		}
		if (!test_id || isNaN(test_id)) {
			return res
				.status(400)
				.json({ message: 'Parámetro test_id inválido' });
		}

		const removed = await unlinkTestFromCourse(course_id, test_id);
		const tests = await getAllTestCourse({ course_id });
		res.status(200).json({ course_id, test_id, removed, tests });
	} catch (error) {
		return respondTestError(res, error, 'Error al desvincular examen:');
	}
};

export const ListTestCourses = async (req, res) => {
	try {
		const test_id = parseInt(req.params.test_id);
		if (!test_id || isNaN(test_id)) {
			return res
				.status(400)
				.json({ message: 'Parámetro test_id inválido' });
		}
		const data = await getCoursesByTest(test_id);
		res.status(200).json(data);
	} catch (error) {
		return respondTestError(res, error, 'Error al listar cursos del examen:');
	}
};

export const CloneTest = async (req, res) => {
	try {
		const test_id = parseInt(req.params.test_id);
		if (!test_id || isNaN(test_id) || test_id <= 0) {
			return res
				.status(400)
				.json({ message: 'Parámetro test_id inválido' });
		}

		let body;
		try {
			body = await cloneTestSchema.validateAsync(req.body ?? {}, {
				stripUnknown: true,
			});
		} catch (error) {
			return res
				.status(400)
				.json({ message: `Input Validation Error ${error.message}` });
		}

		const result = await cloneTest({
			test_id,
			course_id: body.course_id,
			code: body.code,
			duration: body.duration,
			min_score: body.min_score,
		});

		const cloned = await getTestById({ id: result.test.id });
		res.status(201).json({
			...cloned,
			cloned_from_test_id: result.source_test_id,
			test_question_types_cloned: result.counts.test_question_types,
			questions_cloned: result.counts.questions,
			answers_cloned: result.counts.answers,
		});
	} catch (error) {
		return respondTestError(res, error, 'Error al clonar examen:');
	}
};

export const CreateQuestionTest = async (req, res) => {
	try {
		const data = req.body;
		const {
			test_id,
			question_type_id,
			test_question_type_id,
			header,
		} = data;
		const questionCreate = await createQuestionTest({
			test_id,
			question_type_id,
			test_question_type_id,
			header,
		});
		const newQuestion = await getQuestionById({
			id: questionCreate.id,
		});
		res.status(201).send(newQuestion);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};
export const UpdateQuestionTest = async (req, res) => {
	try {
		const data = req.body;
		const { id, header, status } = data;
		await updateQuestionTest({
			id,
			header,
			status,
		});
		const newQuestion = await getQuestionById({ id });
		res.status(201).send(newQuestion);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const DeleteQuestionTest = async (req, res) => {
	try {
		const question_id = parseInt(req.params.question_id);
		if (!question_id || isNaN(question_id)) {
			return res
				.status(400)
				.json({ error: 'Parámetro question_id inválido' });
		}

		await deleteQuestionById(question_id);
		res.status(204).send();
	} catch (error) {
		if (error.message === 'Question not found') {
			return res.status(404).json({ error: error.message });
		}
		if (error.message === 'Question has attempts') {
			return res.status(409).json({
				error:
					'La pregunta ya fue usada en un intento de examen y no puede eliminarse',
			});
		}
		console.error('Error al eliminar la pregunta:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const DeleteQuestionsByTest = async (req, res) => {
	try {
		const test_id = parseInt(req.params.test_id);
		if (!test_id || isNaN(test_id)) {
			return res
				.status(400)
				.json({ error: 'Parámetro test_id inválido' });
		}

		const { question_type_id, test_question_type_id } = req.query;
		const filters = {};
		if (question_type_id && !isNaN(question_type_id) && parseInt(question_type_id) > 0) {
			filters.question_type_id = parseInt(question_type_id);
		}
		if (test_question_type_id && !isNaN(test_question_type_id) && parseInt(test_question_type_id) > 0) {
			filters.test_question_type_id = parseInt(test_question_type_id);
		}

		const result = await deleteQuestionsByTestId(test_id, filters);
		res.status(200).json(result);
	} catch (error) {
		if (error.message === 'Test not found') {
			return res.status(404).json({ error: error.message });
		}
		if (error.message === 'Questions have attempts') {
			return res.status(409).json({
				error:
					'Una o más preguntas ya fueron usadas en un intento de examen y no pueden eliminarse',
			});
		}
		console.error('Error al eliminar las preguntas del test:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const CreateAnswerQuestionTest = async (req, res) => {
	try {
		const data = req.body;
		const { test_id, question_id, value } = data;
		const answer = await createAnswerQuestionTest({
			test_id,
			question_id,
			value,
		});
		if (answer) {
			const newQuestion = await getQuestionById({ id: question_id });
			res.status(201).send(newQuestion);
		} else {
			throw new Error('Answer not created');
		}
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const UpdateAnswerQuestionTest = async (req, res) => {
	try {
		const data = req.body;
		const { id, value, is_correct, status } = data;
		const question_id = parseInt(req.params.question_id);
		await updateAnswerQuestionTest({
			id,
			value,
			is_correct,
			status,
		});
		const newQuestion = await getQuestionById({ id: question_id });
		res.status(201).send(newQuestion);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const UpdateTestQuestionType = async (req, res) => {
	try {
		const data = req.body;
		const {
			id,
			amount,
			value,
			question_type_id,
			status,
			test_id,
		} = data;
		if (id > 0) {
			const updateTQT = await updateTestQuestionType({
				id,
				amount,
				value,
				status,
			});
			if (updateTQT) {
				const test = await getTestById(test_id);
				res.status(201).send(test);
			}
		} else {
			const createTQT = await createTestQuestionType({
				amount,
				value,
				question_type_id,
				status,
				test_id,
			});

			if (createTQT) {
				const test = await getTestById(test_id);
				res.status(201).send(test);
			}
		}
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const ListAnswerQuestion = async (req, res) => {
	const id = req.params.id;
	try {
		const answer = await getAnswerQuestion(id);
		res.send(answer);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};
export const CourseStudentTestDetails = async (req, res) => {
	const id = req.params.id;
	try {
		const courseStudentTestSelected =
			await getCourseStudentTestById(id);
		res.send(courseStudentTestSelected);
	} catch (error) {
		console.error('Error en la creacion:', error.message);
		console.log(error.message);

		return res.status(400).send(`Error ${error.message}`);
		// .send(`Error ${course_student_id}`)
	}
};
export const CourseStudentTest = async (req, res) => {
	try {
		const currentDate = moment();
		const courseStudent = await getCourseStudentById(
			req.params.course_student_id,
		);
		if (!courseStudent) {
			return res
				.status(404)
				.json({ message: 'Matrícula del alumno no encontrada' });
		}
		await assertCourseIsActive(courseStudent.course_id);
		const test = await getActiveTestByCourse(courseStudent.course_id);
		if (!test) {
			return res
				.status(404)
				.json({ message: 'El curso no tiene un examen activo' });
		}
		const testData = await getTestById(test.id);
		let exist = false;
		let course_student_id = -1;
		const filters = {
			course_student_id: req.params.course_student_id,
			test_id: test.id,
			finished: false,
			date: req.body.date,
		};
		const details = await getCourseStudentTest(filters);
		if (details.length > 0) {
			const data = details.pop();
			//TIMEZONE TO DO
			const dateTest = moment(data.date).add(4, 'hours');
			const horas = currentDate.diff(dateTest, 'hours', true);
			if (horas < 2 && horas > 0) {
				exist = true;
				course_student_id = data.id;
			}
		}
		if (!exist) {
			await assertStudentRoleActiveById(courseStudent.student_id);
			const courseStudentTest = await createCourseStudentTest(
				filters.course_student_id,
				filters.test_id,
			);

			for (
				let index = 0;
				index < testData.test_question_types.length;
				index++
			) {
				const TQT = testData.test_question_types[index];
				if (TQT.question_type_id != 4 && TQT.amount > 0) {
					await CourseStudentTestQuestions(
						courseStudentTest,
						TQT.question_type_id,
						TQT.amount,
					);
				} else if (TQT.question_type_id === 4 && TQT.amount > 0) {
					const questionFilters = {
						test_id: filters.test_id,
						question_type_id: 4,
					};
					const questionsType_4 =
						await getQuestionTest(questionFilters);
					for (const questionType_4 of questionsType_4) {
						await createCourseStudentTestQuestion(
							courseStudentTest.course_id,
							courseStudentTest.student_id,
							courseStudentTest.test_id,
							courseStudentTest.course_student_id,
							courseStudentTest.id,
							questionType_4.id,
						);
					}
				}
			}
			course_student_id = courseStudentTest.id;
		}

		const courseStudentTestSelected =
			await getCourseStudentTestById(course_student_id);
		res.send(courseStudentTestSelected);
	} catch (error) {
		console.error('Error en la creacion:', error.message);
		console.log(error.message);

		if (error.status) {
			return res.status(error.status).json({ message: error.message });
		}
		return res.status(400).send(`Error ${error.message}`);
	}
};

const CourseStudentTestQuestions = async (
	courseStudentTest,
	question_type_id,
	question_Amount,
) => {
	const filters = {
		test_id: courseStudentTest.test_id,
		question_type_id: question_type_id,
	};
	const questions = await getQuestionTest(filters);
	const id = questions.map((question) => {
		return question.id;
	});
	try {
		const random_id = getRandomSubset(id, question_Amount);
		console.log(random_id);
		for (const new_id of random_id) {
			await createCourseStudentTestQuestion(
				courseStudentTest.course_id,
				courseStudentTest.student_id,
				courseStudentTest.test_id,
				courseStudentTest.course_student_id,
				courseStudentTest.id,
				new_id,
			);
		}
	} catch (error) {
		console.log(error);
	}
	return id;
};

export const CourseStudentTestAnswer = async (req, res) => {
	try {
		const CSTA = req.body.courseStudentTestAnswer;
		const exist = await getCourseStudentTestAnswerByQuestion(
			CSTA.course_student_test_question_id,
		);
		if (exist) {
			const data = await updateCourseStudentTestAnswer(
				CSTA.course_student_test_question_id,
				CSTA.resp,
			);
			return res.send(data);
		} else {
			const data = await createCourseStudentTestAnswer({
				course_student_test_id: CSTA.course_student_test_id,
				course_student_test_question_id:
					CSTA.course_student_test_question_id,
				course_student_id: CSTA.course_student_id,
				question_id: CSTA.question_id,
				student_id: CSTA.student_id,
				resp: CSTA.resp,
				test_id: CSTA.test_id,
				course_id: CSTA.course_id,
			});
			return res.send(data);
		}
	} catch (error) {
		console.error('Error en la creacion:', error.message);
		console.log(error.message);

		return res.status(400).send(`Error ${error.message}`);
	}
};

export const CourseStudentTestEnd = async (req, res) => {
	try {
		//prueba del front  20 segundos de timeout
		// await new Promise((resolve) => setTimeout(resolve, 20000));
		const course_student_test_id = req.body.course_student_test_id;
		const filters = {
			course_student_test_id: course_student_test_id,
		};
		const courseStudentTestAnswers =
			await getAllCourseStudentTestAnswer(filters);
		const score = await evaluateAnswers(courseStudentTestAnswers);
		await resolveCourseStudentTest(
			filters.course_student_test_id,
			score,
			false,
		);
		const dataResponse = {
			answers: courseStudentTestAnswers,
			score: score,
		};
		return res.send(dataResponse);
	} catch (error) {
		console.error('Error en la creacion:', error.message);
		console.log(error.message);

		return res.status(400).send(`Error ${error.message}`);
	}
};

/**
 * Reabre un intento ya presentado y evaluado para que el alumno continúe
 * respondiendo las preguntas del mismo examen. Solo administradores.
 *
 * `POST /api/test/courseStudentTest/:course_student_test_id/reactivate`
 * - Idempotente: si el intento sigue abierto responde 200 sin cambios.
 * - Conserva preguntas, respuestas y el puntaje histórico de la matrícula.
 */
export const ReactivateCourseStudentTest = async (req, res) => {
	try {
		const course_student_test_id = Number(
			req.params.course_student_test_id,
		);
		if (
			!Number.isInteger(course_student_test_id) ||
			course_student_test_id <= 0
		) {
			return res
				.status(400)
				.json({ message: 'Parámetro course_student_test_id inválido' });
		}

		await reactivateCourseStudentTest(course_student_test_id);
		const courseStudentTestSelected = await getCourseStudentTestById(
			course_student_test_id,
		);
		res.send(courseStudentTestSelected);
	} catch (error) {
		console.error('Error al reactivar el intento:', error.message);
		if (error.status) {
			return res.status(error.status).json({ message: error.message });
		}
		return res.status(400).send(`Error ${error.message}`);
	}
};

export const evaluateAnswers = async (courseStudentTestAnswers) => {
	let score = 0;

	for (const answer of courseStudentTestAnswers) {
		// Parseo defensivo de resp
		let resp;
		try {
			resp =
				typeof answer.resp === 'string'
					? JSON.parse(answer.resp)
					: answer.resp;
		} catch (e) {
			console.error(
				`Error parseando resp del answer id ${answer.id}:`,
				answer.resp,
				e,
			);
			await resolveCourseStudentTestAnswer(answer.id, 0);
			continue;
		}

		const scoreValue = answer.question.test_question_type.value;
		const questionTypeId = answer.question.question_type_id;

		// Mapeamos todas las respuestas con sus flags
		const correct_answers = answer.question.answers.map((a) => ({
			id: a.id,
			is_correct: a.is_correct,
			value: cleanString(a.value),
		}));

		// Solo las marcadas como correctas
		const only_correct = correct_answers.filter((a) => a.is_correct);
		const countResp = correct_answers.length;

		let questionScore = 0;

		switch (questionTypeId) {
			case 1:
			case 3: {
				// resp es un id numérico — normalizamos ambos lados
				const respId = Number(resp);
				const correctId = Number(correct_answers[0]?.id);

				if (!isNaN(respId) && respId === correctId) {
					questionScore = scoreValue;
					console.log(
						`Answer ${answer.id} [tipo ${questionTypeId}]: CORRECTA`,
					);
				} else {
					console.log(
						`Answer ${answer.id} [tipo ${questionTypeId}]: INCORRECTA (resp: ${respId}, correcta: ${correctId})`,
					);
				}
				break;
			}

			case 2: {
				// resp es array de objetos { id, check }
				if (!Array.isArray(resp)) {
					console.error(
						`Answer ${answer.id} [tipo 2]: resp no es array`,
						resp,
					);
					break;
				}

				const markedIds = resp
					.filter((r) => r.check)
					.map((r) => Number(r.id));

				let correctas = 0;
				let incorrectas = 0;

				for (const markedId of markedIds) {
					const found = correct_answers.find(
						(a) => Number(a.id) === markedId,
					);
					if (found && found.is_correct) {
						correctas++;
					} else {
						incorrectas++;
					}
				}

				questionScore = redondear(
					(correctas * scoreValue) / countResp -
						(incorrectas * scoreValue) / countResp,
					4,
				);
				// No permitir score negativo por pregunta
				questionScore = Math.max(0, questionScore);

				console.log(
					`Answer ${answer.id} [tipo 2]: correctas=${correctas}, incorrectas=${incorrectas}, score=${questionScore}`,
				);
				break;
			}

			case 4:
			case 5: {
				// resp es array de strings que se comparan contra los valores correctos
				if (!Array.isArray(resp)) {
					console.error(
						`Answer ${answer.id} [tipo ${questionTypeId}]: resp no es array`,
						resp,
					);
					break;
				}

				let correctas = 0;

				for (const detalle of resp) {
					const cleaned = cleanString(detalle);
					if (!cleaned) continue; // ignorar vacíos

					const match = only_correct.find((a) => a.value === cleaned);
					if (match) {
						correctas++;
					}
				}

				// Usamos only_correct.length como denominador, no countResp
				const denominator = only_correct.length || countResp;
				questionScore = redondear(
					(correctas * scoreValue) / denominator,
					4,
				);

				console.log(
					`Answer ${answer.id} [tipo ${questionTypeId}]: correctas=${correctas}/${denominator}, score=${questionScore}`,
				);
				break;
			}

			default:
				console.warn(
					`Answer ${answer.id}: question_type_id desconocido (${questionTypeId})`,
				);
				break;
		}

		score += questionScore;
		await resolveCourseStudentTestAnswer(answer.id, questionScore);
	}

	return redondear(score, 4);
};

export const UpdateCourseStudentTestScore = async (req, res) => {
	try {
		const course_student_test_id = req.body.course_student_test_id;
		const course_student_test_answer_id =
			req.body.course_student_test_answer_id;
		const score = req.body.score;

		await resolveCourseStudentTestAnswer(
			parseInt(course_student_test_answer_id),
			parseFloat(score),
		);
		const totalScore = await getTotalScore(course_student_test_id);
		await resolveCourseStudentTest(
			course_student_test_id,
			totalScore,
			true,
		);
		const courseStudentTestSelected = await getCourseStudentTestById(
			course_student_test_id,
		);
		res.send(courseStudentTestSelected);
	} catch (error) {
		console.error('Error en la creacion:', error.message);
		console.log(error.message);

		return res.status(400).send(`Error ${error.message}`);
	}
};
export const getQuestionsByTest = async (req, res) => {
	try {
		const { test_id } = req.params;

		if (!test_id || isNaN(test_id)) {
			return res
				.status(400)
				.json({ error: 'Parámetro test_id inválido' });
		}

		const questions = await getQuestionTest({
			test_id: parseInt(test_id),
		});

		res.status(200).json(questions);
	} catch (error) {
		console.error('Error al obtener preguntas del examen:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ListAllTestsByStudent = async (req, res) => {
	try {
		const student_id = parseInt(req.params.student_id);
		const course_student_id = req.query.course_student_id
			? parseInt(req.query.course_student_id)
			: null;

		if (!student_id || isNaN(student_id)) {
			return res
				.status(400)
				.json({ error: 'Parámetro student_id inválido' });
		}

		const tests = await getAllCourseStudentTestByStudentId(
			student_id,
			course_student_id,
		);

		res.status(200).json(tests);
	} catch (error) {
		console.error('Error al obtener exámenes del estudiante:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

// =============================================================================
// Reportes de examen — /api/test/reports
//
// Todos son de solo lectura: nunca recalculan ni escriben scores. La respuesta
// de `resp` la deserializa `resolveStudentResponse` y el veredicto por pregunta
// lo deriva `deriveAnswerResult` a partir del score ya almacenado.
// Contrato completo en CONTRACTS.md.
// =============================================================================

const parseOptionalStatus = (status) => {
	if (typeof status === 'undefined') return undefined;
	return status === 'true' ? true : status === 'false' ? false : undefined;
};

const isPositiveInt = (value) => {
	if (value === undefined || value === null || value === '') return false;
	const n = Number(value);
	return Number.isInteger(n) && n > 0;
};

/**
 * Valida los ids de la ruta de reportes. Ojo: `Number(undefined)` es `NaN`, no
 * `undefined`, así que hay que comprobar la presencia del param antes de
 * convertirlo, o los endpoints sin `:course_student_test_id` fallarían siempre.
 * `invalid` nombra el param concreto que provoked el 400.
 */
const readReportParams = (req) => {
	const { test_id, course_student_test_id } = req.params;
	const hasCst =
		course_student_test_id !== undefined &&
		course_student_test_id !== '';

	if (!isPositiveInt(test_id)) return { ok: false, invalid: 'test_id' };
	if (hasCst && !isPositiveInt(course_student_test_id)) {
		return { ok: false, invalid: 'course_student_test_id' };
	}

	return {
		ok: true,
		testId: Number(test_id),
		cstId: hasCst ? Number(course_student_test_id) : undefined,
	};
};

const respondInvalidId = (res, name) =>
	res.status(400).json({ error: `Parámetro ${name} inválido` });

export const ReportListTests = async (req, res) => {
	try {
		const { status, course_id } = req.query;

		if (course_id && isNaN(course_id)) {
			return respondInvalidId(res, 'course_id');
		}

		const tests = await getTestSummaries({
			status: parseOptionalStatus(status),
			course_id: course_id ? parseInt(course_id) : undefined,
		});

		res.status(200).json(tests);
	} catch (error) {
		console.error('Error al obtener el resumen de exámenes:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

const respondTestReport = async (res, loader, testId, filters) => {
	const payload = await loader(testId, filters);
	if (!payload) {
		return res.status(404).json({ error: 'Test not found' });
	}
	return res.status(200).json(payload);
};

export const ReportTestQuestions = async (req, res) => {
	try {
		const { ok, testId } = readReportParams(req);
		if (!ok) return respondInvalidId(res, 'test_id');

		const { status, question_type_id } = req.query;
		if (question_type_id && isNaN(question_type_id)) {
			return respondInvalidId(res, 'question_type_id');
		}

		return await respondTestReport(res, getTestQuestionSheet,
	getTestMonitoringAttempts, testId, {
			status: parseOptionalStatus(status),
			question_type_id: question_type_id
				? parseInt(question_type_id)
				: undefined,
		});
	} catch (error) {
		console.error('Error al obtener la hoja de preguntas:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ReportTestCorrectAnswers = async (req, res) => {
	try {
		const { ok, testId } = readReportParams(req);
		if (!ok) return respondInvalidId(res, 'test_id');

		const { status, question_type_id } = req.query;
		if (question_type_id && isNaN(question_type_id)) {
			return respondInvalidId(res, 'question_type_id');
		}

		return await respondTestReport(res, getTestCorrectAnswers, testId, {
			status: parseOptionalStatus(status),
			question_type_id: question_type_id
				? parseInt(question_type_id)
				: undefined,
		});
	} catch (error) {
		console.error('Error al obtener las respuestas correctas:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

/** Común a los 3 reportes de intento: valida ids y devuelve los filtros. */
const respondAttemptReport = async (res, loader, params, req) => {
	if (!params.ok) return respondInvalidId(res, params.invalid);

	const { status, question_type_id } = req.query;
	if (question_type_id && isNaN(question_type_id)) {
		return respondInvalidId(res, 'question_type_id');
	}

	const payload = await loader(params.testId, params.cstId, {
		status: parseOptionalStatus(status),
		question_type_id: question_type_id
			? parseInt(question_type_id)
			: undefined,
	});

	if (!payload) {
		return res.status(404).json({ error: 'CourseStudentTest not found' });
	}
	return res.status(200).json(payload);
};

export const ReportTestAttemptDetail = async (req, res) => {
	try {
		return await respondAttemptReport(
			res,
			getTestAttemptDetail,
			readReportParams(req),
			req,
		);
	} catch (error) {
		console.error('Error al obtener el detalle del intento:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ReportTestAttemptAnswers = async (req, res) => {
	try {
		return await respondAttemptReport(
			res,
			getTestAttemptAnswers,
			readReportParams(req),
			req,
		);
	} catch (error) {
		console.error('Error al obtener las respuestas del intento:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ReportTestAttemptQuestions = async (req, res) => {
	try {
		return await respondAttemptReport(
			res,
			getTestAttemptQuestions,
			readReportParams(req),
			req,
		);
	} catch (error) {
		console.error(
			'Error al obtener las preguntas del intento:',
			error,
		);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ReportTestResults = async (req, res) => {
	try {
		const { ok, testId } = readReportParams(req);
		if (!ok) return respondInvalidId(res, 'test_id');

		const { student_id, finished, pageSize, currentPage } = req.query;

		if (student_id && isNaN(student_id)) {
			return respondInvalidId(res, 'student_id');
		}
		if (finished && finished !== 'true' && finished !== 'false') {
			return respondInvalidId(res, 'finished');
		}
		// `pageSize` admite -1 (= todos) o >= 1. `currentPage` siempre >= 1.
		// Cualquier otro valor generaría un LIMIT/OFFSET negativo, que MySQL
		// rechaza con error de sintaxis.
		if (pageSize) {
			const size = Number(pageSize);
			if (!Number.isInteger(size) || (size !== -1 && size < 1)) {
				return respondInvalidId(res, 'pageSize');
			}
		}
		if (currentPage) {
			const page = Number(currentPage);
			if (!Number.isInteger(page) || page < 1) {
				return respondInvalidId(res, 'currentPage');
			}
		}

		const results = await getTestResults(testId, {
			student_id: student_id ? parseInt(student_id) : undefined,
			finished: parseOptionalStatus(finished),
			pageSize: pageSize ? parseInt(pageSize) : 10,
			currentPage: currentPage ? parseInt(currentPage) : 1,
		});

		res.status(200).json(results);
	} catch (error) {
		console.error('Error al obtener los resultados del examen:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

// -----------------------------------------------------------------------------
// Monitoreo en tiempo real de intentos (solo lectura, admin)
// -----------------------------------------------------------------------------

export const ReportTestMonitoringAttempts = async (req, res) => {
	try {
		const { ok, testId } = readReportParams(req);
		if (!ok) return respondInvalidId(res, 'test_id');

		const { student_id, finished, active_only, pageSize, currentPage } = req.query;

		if (student_id && isNaN(student_id)) {
			return respondInvalidId(res, 'student_id');
		}

		const finishedValue = parseOptionalStatus(finished);
		if (typeof finished !== 'undefined' && typeof finishedValue === 'undefined') {
			return respondInvalidId(res, 'finished');
		}

		const activeOnlyValue = parseOptionalStatus(active_only);
		if (typeof active_only !== 'undefined' && typeof activeOnlyValue === 'undefined') {
			return respondInvalidId(res, 'active_only');
		}

		if (typeof pageSize !== 'undefined') {
			const n = Number(pageSize);
			const valid = n === -1 || (Number.isInteger(n) && n >= 1);
			if (!valid) return respondInvalidId(res, 'pageSize');
		}

		if (typeof currentPage !== 'undefined') {
			const n = Number(currentPage);
			if (!Number.isInteger(n) || n < 1) {
				return respondInvalidId(res, 'currentPage');
			}
		}

		const payload = await getTestMonitoringAttempts(testId, {
			student_id: student_id ? parseInt(student_id) : undefined,
			finished: finishedValue,
			active_only: activeOnlyValue,
			pageSize,
			currentPage,
		});
		res.status(200).json(payload);
	} catch (error) {
		console.error('Error al obtener monitoreo de intentos:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};

export const ReportTestMonitoringAttemptDetail = async (req, res) => {
	try {
		const { ok, invalid, testId, cstId } = readReportParams(req);
		if (!ok) return respondInvalidId(res, invalid);

		const { status, question_type_id } = req.query;
		if (question_type_id && isNaN(question_type_id)) {
			return respondInvalidId(res, 'question_type_id');
		}

		// Incluye respuesta deserializada, veredicto y respuestas correctas
		// para que el admin supervise en tiempo real qué respondió el alumno.
		const payload = await getTestAttemptAnswers(testId, cstId, {
			status: parseOptionalStatus(status),
			question_type_id: question_type_id ? parseInt(question_type_id) : undefined,
		});
		if (!payload) {
			return res.status(404).json({ error: 'CourseStudentTest not found' });
		}
		return res.status(200).json(payload);
	} catch (error) {
		console.error('Error al obtener detalle de monitoreo del intento:', error);
		res.status(500).json({ error: 'Error interno del servidor' });
	}
};
