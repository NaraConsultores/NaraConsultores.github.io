import { D as toCents, E as requireCondition, M as localDateKey, O as recordedOpeningImport, S as supplierPaymentCondition, _ as AVAILABLE_CREDIT_PROJECTION, b as storedSupplierConfig, f as sessionReducer, k as requireStatementCompany, v as currentSupplierConfig, x as validPaymentDate, y as sameStatementAccount } from "./processor.mjs";
//#region scripts/prepare-revolving-opening.mjs
var concepts = {
	TMC: {
		unprocessedOrders: "ordenes_pendientes_de_procesar",
		freightAndInsurance: "flete_y_seguro"
	},
	Mobis: {
		newModelOrder: "pedido_modelo_nuevo_y_refuerzo",
		backorder: "backorder"
	}
};
/** Apply the confirmed account boundaries to a local session using the payment reducers. */
function prepareRevolvingOpenings(state, evidence, { at, actor }) {
	requireCondition(evidence?.moneda === "USD" && /^[0-9a-f]{64}$/.test(evidence.sha256) && evidence.cuentas?.length === 2 && new Set(evidence.cuentas.map((row) => row.hoja)).size === 2 && evidence.cuentas.every((row) => concepts[row.hoja]) && typeof actor === "string" && actor.trim() && localDateKey(at), "Seleccione la evidencia aprobada de TMC y Mobis, con actor y fecha de carga.");
	const actions = [], receipts = [];
	let next = state;
	function apply(type, id, payload) {
		const action = {
			type,
			id,
			payload,
			role: "Admin",
			at,
			actor,
			[recordedOpeningImport]: true
		};
		next = sessionReducer(next, action);
		actions.push(action);
	}
	for (const row of evidence.cuentas) {
		const { codigo: code, hoja: sheet, fecha_corte_confirmada: date } = row;
		requireCondition(validPaymentDate(date) && date <= localDateKey(at), "La fecha de corte aún no está confirmada para " + sheet + ".");
		const suppliers = (state.supplierMasters || []).filter((item) => item.active !== false && String(item.jdeCode).trim() === code);
		requireCondition(suppliers.length && new Set(suppliers.map((item) => item.label.trim().toUpperCase())).size === 1, "Verifique el proveedor de " + sheet + " con código " + code + ".");
		const company = requireStatementCompany(row.compania);
		const master = suppliers.find((item) => item.company === company) || suppliers.find((item) => !item.company);
		requireCondition(company && master, "Confirme la compañía del saldo inicial de " + sheet + ".");
		const scope = {
			supplier: master.label,
			currency: evidence.moneda,
			supplierMasterId: master.id,
			company,
			accountScope: "supplier_company"
		};
		requireCondition(supplierPaymentCondition(next, scope)?.conditionId === "revolvente", "Confirme la condición revolvente de " + master.label + " en Administración.");
		const current = storedSupplierConfig(next, scope);
		const key = "APERTURA-" + date + "-" + code + "-" + company;
		const openingBalance = row.saldo_final.valor;
		const openingEvidence = {
			sha256: evidence.sha256,
			sheet,
			balanceCell: row.saldo_final.celda,
			pendingOrdersCell: row.pedidos_en_proceso.celda,
			pendingOrdersCents: toCents(row.pedidos_en_proceso.valor)
		};
		const sourceText = sheet + "!" + openingEvidence.balanceCell + " · " + evidence.origen;
		if (current?.operationalRevolving) requireCondition(current.openingDate === date && current.openingBalance === openingBalance && current.openingEvidence?.sha256 === evidence.sha256, "Ya existe un saldo inicial distinto para " + master.label + ".");
		else apply("PAY_SAVE_SUPPLIER_PAYMENT_CONFIG", key, {
			scope,
			expectedVersion: current?.version || 0,
			revolventApplicable: true,
			operationalRevolving: true,
			registerOpening: true,
			openingBalance,
			openingDate: date,
			openingObservation: sourceText,
			openingEvidence,
			monthlyBudget: row.presupuesto.valor,
			reserve: row.reserva.valor,
			reserveApplicable: "aplica",
			projectionConceptSettings: Object.fromEntries(Object.keys(concepts[sheet]).map((id) => [id, "posterior"])),
			changeReason: "Corte de apertura confirmado por el usuario."
		});
		const config = currentSupplierConfig(next, scope);
		const conceptValues = Object.fromEntries(Object.entries(concepts[sheet]).map(([id, source]) => [id, row[source].valor]));
		const cutFor = () => (next.paymentStatements || []).find((item) => item.period === date && sameStatementAccount(next, item, scope));
		const existingCut = cutFor();
		const saved = existingCut?.events?.some((event) => event.id === key + "-PROYECCION");
		if (!saved && existingCut && existingCut.supplierConfig?.version !== config.version) apply("PAY_USE_SUPPLIER_PAYMENT_CONFIG", key + "-PERFIL", { statementId: existingCut.id });
		if (!saved) apply("PAY_SAVE_STATEMENT_PROJECTION", key + "-PROYECCION", {
			scope,
			period: date,
			asOf: date,
			calculationBasis: AVAILABLE_CREDIT_PROJECTION,
			conceptValues,
			requestAmount: row.transferencia_del_ejemplo.valor,
			adjustmentReason: "Transferencia informada en el Control de Pagos.",
			observation: sourceText
		});
		const cut = cutFor();
		receipts.push({
			supplier: master.label,
			company,
			code,
			date,
			openingBalance,
			openingEvidence,
			cutId: cut?.id,
			transitionPaymentIds: config.transitionPaymentIds || [],
			calculation: cut?.projections?.calculationSnapshot
		});
	}
	return {
		state: next,
		receipts,
		actions
	};
}
//#endregion
export { prepareRevolvingOpenings };
