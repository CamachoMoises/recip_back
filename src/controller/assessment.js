import moment from 'moment';

import {
	createCourseStudentAssessment,
	createCourseStudentAssessmentDay,
	createCourseStudentAssessmentLessonDay,
	getCourseStudentAssessmentById,
	getCourseStudentAssessmentDayByCSA,
	getCourseStudentAssessmentDayById,
	getSubjectBySubjectByCSA,
	getSubjectBySubjectId,
	getSubjectsByAssessment,
	getAssessmentScoreAverages,
	updateCourseStudentAssessmentApprove,
	updateCourseStudentAssessmentDay,
	updateCourseStudentAssessmentLessonDay,
	deleteCourseStudentAssessmentLessonDay,
} from '../database/repositories/assessment.js';
import { assertCourseIsActive } from '../database/repositories/course.js';
import { assertStudentRoleActiveById } from '../database/repositories/user.js';
import {
	upsertAssessmentSignature,
	deleteAssessmentSignature,
} from '../database/repositories/assessmentSignature.js';
import { cloudinaryApp, CLOUDINARY_SIGNATURES_FOLDER } from '../app.js';
import { models } from '../database/index.js';
import { extractPublicIdFromUrl } from '../utils/cloudinary.js';

const round1 = (value) =>
	value === null || value === undefined
		? null
		: Math.round(Number(value) * 10) / 10;

const ASSESSMENT_DAY_OPTIONAL_FIELDS = [
	'takeoff_day',
	'takeoff_night',
	'landing_day',
	'landing_night',
	'landing_precision',
	'landing_non_precision',
	'landing_gps',
	'landing_circuit',
	'landing_visual',
	'training_time',
	'check_time',
	'ifr_time',
	'vfr_time',
	'type',
];

const pickAssessmentDayFields = (source = {}) => {
	const fields = {};
	for (const field of ASSESSMENT_DAY_OPTIONAL_FIELDS) {
		const value = source[field];
		if (value === undefined) continue;
		fields[field] = value === '' ? null : value;
	}
	return fields;
};

export const CourseStudentAssessmentDetails = async (req, res) => {
	try {
		const courseStudentAssessmentId = req.params.id;
		const courseStudentAssessment =
			await getCourseStudentAssessmentById({
				id: courseStudentAssessmentId,
			});
		res.send(courseStudentAssessment);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const CourseStudentAssessmentDay = async (req, res) => {
	try {
		const CSA_id = req.query.CSA_id;
		const day = req.query.day;
		const course_id = req.query.course_id;
		const student_id = req.query.student_id;
		const course_student_id = req.query.course_student_id;
		const dayFields = pickAssessmentDayFields(req.query);
		const CSAD_prev = await getCourseStudentAssessmentDayByCSA({
			CSA_id,
			day,
		});
		if (CSAD_prev) {
			if (Object.keys(dayFields).length > 0) {
				await updateCourseStudentAssessmentDay({
					id: CSAD_prev.id,
					...dayFields,
				});
			}
			const CASD = await getCourseStudentAssessmentDayById({
				id: CSAD_prev.id,
			});
			res.send(CASD);
		} else {
			const CASD_created = await createCourseStudentAssessmentDay({
				course_id,
				student_id,
				course_student_id,
				course_student_assessment_id: CSA_id,
				day,
				...dayFields,
			});
			const CASD = await getCourseStudentAssessmentDayById({
				id: CASD_created.id,
			});
			res.send(CASD);
		}
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const CreateCourseStudentAssessment = async (req, res) => {
	try {
		const data = req.body;
		const { course_id, student_id, course_student_id } = data;
		await assertCourseIsActive(course_id);
		await assertStudentRoleActiveById(student_id);
		const date = moment().format('YYYY-MM-DD');
		const courseStudentAssessment =
			await createCourseStudentAssessment({
				course_id,
				student_id,
				course_student_id,
				date,
			});
		const newAssessment = await getCourseStudentAssessmentById({
			id: courseStudentAssessment.id,
		});
		res.status(201).send(newAssessment);
		// res.status(500).send('Internal Server Error');
	} catch (error) {
		console.log(error);
		if (error.status) {
			return res.status(error.status).json({ message: error.message });
		}
		res.status(500).send('Internal Server Error');
	}
};
export const CourseStudentAssessmentApprove = async (req, res) => {
	try {
		const data = req.body;
		const { course_student_assessment_id, approve } = data;
		const courseStudentAssessment =
			await updateCourseStudentAssessmentApprove({
				id: course_student_assessment_id,
				approve,
			});
		res.send(courseStudentAssessment);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const UpdateCourseStudentAssessmentDay = async (req, res) => {
	try {
		const data = req.body;
		const {
			id,
			airport,
			airstrip,
			elevation,
			meteorology,
			temperature,
			qnh,
			wind,
			weight,
			flaps,
			power,
			seat,
			takeoff,
			landing,
			comments,
		} = data;
		const CSAD_update = await updateCourseStudentAssessmentDay({
			id,
			airport,
			airstrip,
			elevation,
			meteorology,
			temperature,
			qnh,
			wind,
			weight,
			flaps,
			power,
			seat,
			takeoff,
			landing,
			comments,
			...pickAssessmentDayFields(data),
		});

		const CASD = await getCourseStudentAssessmentDayById({
			id: CSAD_update.id,
		});
		res.send(CASD);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const ListSubjectsAssessment = async (req, res) => {
	const params = req.query;
	const {
		day,
		course_id,

		course_student_assessment_day_id,
	} = params;
	try {
		const subjects = await getSubjectsByAssessment({
			day,
			course_id,
			course_student_assessment_day_id,
		});
		res.send(subjects);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const ChangeCourseStudentAssessmentLessonDay = async (
	req,
	res,
) => {
	try {
		const data = req.body;
		const {
			id,
			course_id,
			student_id,
			course_student_id,
			course_student_assessment_id,
			course_student_assessment_day_id,
			subject_id,
			subject_lesson_id,
			subject_days_id,
			subject_lesson_days_id,
			item,
			score,
			score_2,
			score_3,
			day,
		} = data;
		if (id) {
			await updateCourseStudentAssessmentLessonDay({
				id,
				item,
				score,
				score_2,
				score_3,
			});
		} else {
			await createCourseStudentAssessmentLessonDay({
				course_id,
				student_id,
				course_student_id,
				course_student_assessment_id,
				course_student_assessment_day_id,
				subject_id,
				subject_lesson_id,
				subject_days_id,
				subject_lesson_days_id,
				item,
				score,
			});
		}
		const subject = await getSubjectBySubjectId({
			day,
			subject_id,
			course_student_assessment_day_id,
		});
		res.send(subject);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};
export const DeleteCourseStudentAssessmentLessonDay = async (
	req,
	res,
) => {
	try {
		const { id, course_student_assessment_day_id } = req.query;
		const hasId = id !== undefined && id !== '';
		const hasDay =
			course_student_assessment_day_id !== undefined &&
			course_student_assessment_day_id !== '';

		if (!hasId && !hasDay) {
			return res.status(400).json({
				success: false,
				error: 'id o course_student_assessment_day_id es requerido.',
			});
		}

		const lessonDetailId = hasId ? Number(id) : undefined;
		const assessmentDayId = hasDay
			? Number(course_student_assessment_day_id)
			: undefined;

		const idIsValid =
			!hasId ||
			(Number.isInteger(lessonDetailId) && lessonDetailId > 0);
		const dayIsValid =
			!hasDay ||
			(Number.isInteger(assessmentDayId) && assessmentDayId > 0);

		if (!idIsValid || !dayIsValid) {
			return res.status(400).json({
				success: false,
				error: 'id y course_student_assessment_day_id deben ser enteros positivos.',
			});
		}

		const result = await deleteCourseStudentAssessmentLessonDay({
			id: lessonDetailId,
			course_student_assessment_day_id: assessmentDayId,
		});

		if (result.deleted === 0) {
			return res.status(404).json({
				success: false,
				error: 'No se encontraron registros de course_student_assessment_lesson_day para eliminar.',
			});
		}

		res.status(200).json({
			success: true,
			deleted: result.deleted,
			ids: result.ids,
		});
	} catch (error) {
		console.error(
			'Error en DeleteCourseStudentAssessmentLessonDay:',
			error,
		);
		res.status(500).json({
			success: false,
			error: 'Error al eliminar los detalles de evaluación.',
		});
	}
};

export const CourseStudentAssessmentData = async (req, res) => {
	try {
		let CASD = null;
		const CSA_id = req.query.CSA_id;
		const courseStudentAssessment =
			await getCourseStudentAssessmentById({
				id: CSA_id,
			});
		if (courseStudentAssessment.course_id) {
			CASD = await getSubjectBySubjectByCSA({
				CSA_id,
				course_id: courseStudentAssessment.course_id,
			});
		} else {
			throw new Error(
				'Cannot find Course Student Assessment Day for this Course Student Assessment',
			);
		}

		const averages = await getAssessmentScoreAverages({ CSA_id });
		const perDayMap = {};
		averages.perDay.forEach((row) => {
			perDayMap[row.course_student_assessment_day_id] = round1(
				row.score_average,
			);
		});

		const csaJSON = courseStudentAssessment.toJSON();
		if (csaJSON.CourseStudentAssessmentDays) {
			csaJSON.CourseStudentAssessmentDays.forEach((day) => {
				day.score_average = perDayMap[day.id] ?? null;
			});
		}
		csaJSON.course_score_average = round1(averages.course);

		res.send({ CSA: csaJSON, CASD });
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const SaveSignatures = async (req, res) => {
	try {
		const { CSAD_id, signature1, signature2, signature3 } = req.body;

		const hasAnySignature = signature1 || signature2 || signature3;
		if (!hasAnySignature) {
			return res.status(400).json({
				success: false,
				error: 'No se proporcionaron firmas para guardar.',
			});
		}

		const uploadResults = await Promise.all([
			signature1 ? uploadSignature(signature1, 1, CSAD_id) : null,
			signature2 ? uploadSignature(signature2, 2, CSAD_id) : null,
			signature3 ? uploadSignature(signature3, 3, CSAD_id) : null,
		]);

		const dbPromises = uploadResults
			.filter(Boolean)
			.map(({ type, cloudinaryUrl }) =>
				upsertAssessmentSignature(CSAD_id, type, cloudinaryUrl),
			);

		await Promise.all(dbPromises);

		const uploadedSignatures = {};
		uploadResults.forEach((result) => {
			if (!result) return;
			const key =
				result.type === 1
					? 'studentSignatureUrl'
					: result.type === 2
						? 'instructorSignatureUrl'
						: 'fcaaSignatureUrl';
			uploadedSignatures[key] = result.cloudinaryUrl;
		});

		res.status(200).json({
			success: true,
			message: 'Firmas procesadas correctamente.',
			data: uploadedSignatures,
		});
	} catch (error) {
		console.error('Error en SaveSignatures:', error);
		res.status(500).json({
			success: false,
			error: 'Error al procesar las firmas.',
		});
	}
};

export const DeleteAssessmentSignature = async (req, res) => {
	try {
		const { CSAD_id, type } = req.query;

		if (!CSAD_id || !type) {
			return res.status(400).json({
				success: false,
				error: 'CSAD_id y type son requeridos.',
			});
		}

		const typeNum = parseInt(type);
		if (![1, 2, 3].includes(typeNum)) {
			return res.status(400).json({
				success: false,
				error: 'type debe ser 1, 2 o 3.',
			});
		}

		const existing = await models.AssessmentSignature.findOne({
			where: { csad_id: CSAD_id, signature_type: typeNum },
		});
		const publicId =
			extractPublicIdFromUrl(existing?.signature_url) ||
			`${CLOUDINARY_SIGNATURES_FOLDER}/signature_${typeNum}_${CSAD_id}`;

		await cloudinaryApp.uploader.destroy(publicId);

		await deleteAssessmentSignature(CSAD_id, typeNum);

		res.status(200).json({
			success: true,
			message: 'Firma eliminada correctamente.',
		});
	} catch (error) {
		console.error('Error en DeleteAssessmentSignature:', error);
		res.status(500).json({
			success: false,
			error: 'Error al eliminar la firma.',
		});
	}
};

const uploadSignature = async (
	signatureData,
	signatureType,
	CSAD_id,
) => {
	if (!signatureData) return null;

	const publicId = `signature_${signatureType}_${CSAD_id}`;

	const cloudinaryResult = await cloudinaryApp.uploader.upload(signatureData, {
		public_id: publicId,
		folder: CLOUDINARY_SIGNATURES_FOLDER,
		format: 'webp',
		overwrite: true,
		transformation: [{ quality: 'auto' }],
	});

	return {
		type: signatureType,
		cloudinaryUrl: cloudinaryResult.secure_url,
	};
};
