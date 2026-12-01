'use strict';

module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.addColumn('email_history', 'nombre_destinatario', {
			type: Sequelize.STRING(255),
			allowNull: true,
			defaultValue: null,
		});
	},

	async down(queryInterface) {
		await queryInterface.removeColumn('email_history', 'nombre_destinatario');
	},
};
