import { createEmailHistorySchema } from '../database/imput_validation/emailHistory.js';
import {
	getAllEmailHistories,
	createEmailHistory,
	deleteEmailHistory,
} from '../database/repositories/emailHistory.js';
import { getUserById } from '../database/repositories/user.js';

export const ListEmailHistories = async (req, res) => {
	try {
		const requester = await getUserById(req.user.id);
		const isAdmin = requester.is_superuser === true;
		const rawUserId = req.query.user_id;
		const hasFilter = rawUserId !== undefined && rawUserId !== '';

		let requestedId;
		if (hasFilter) {
			requestedId = Number(rawUserId);
			if (!Number.isInteger(requestedId) || requestedId <= 0) {
				return res.status(400).json({ message: 'user_id inválido' });
			}
		}

		if (!isAdmin) {
			if (hasFilter && requestedId !== Number(req.user.id)) {
				return res.status(403).json({
					message: 'No autorizado para ver el historial de otros usuarios',
				});
			}
			const emailHistories = await getAllEmailHistories(Number(req.user.id));
			return res.send(emailHistories);
		}

		const emailHistories = await getAllEmailHistories(
			hasFilter ? requestedId : undefined,
		);
		return res.send(emailHistories);
	} catch (error) {
		console.log(error);
		if (error.message === 'User not found') {
			return res.status(401).json({ message: 'Usuario no encontrado' });
		}
		return res.status(500).json({ message: 'Internal Server Error' });
	}
};

export const CreateEmailHistory = async (req, res) => {
	const data = { ...req.body };
	// convertTypes convierte strings numéricas a Number; normalizamos para evitar
	// que un nombre numérico puro falle la validación Joi de string.
	if (data.nombre_destinatario !== undefined && data.nombre_destinatario !== null) {
		data.nombre_destinatario = String(data.nombre_destinatario);
	}
	const { error, value } = createEmailHistorySchema.validate(data);
	if (error) {
		return res
			.status(400)
			.send(`Input Validation Error ${error.message}`);
	}
	try {
		const emailHistory = await createEmailHistory(value);
		res.status(201).send(emailHistory);
	} catch (error) {
		console.log(error);
		res.status(500).send('Internal Server Error');
	}
};

export const DeleteEmailHistory = async (req, res) => {
	const { id } = req.params;
	try {
		await deleteEmailHistory(id);
		res.status(204).send();
	} catch (error) {
		console.log(error);
		if (error.message === 'Email history not found') {
			return res.status(404).send('Email history not found');
		}
		res.status(500).send('Internal Server Error');
	}
};
