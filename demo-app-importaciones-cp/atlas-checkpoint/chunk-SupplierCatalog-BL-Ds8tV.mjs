import { C as supplierPaymentCondition, M as isOfficialSupplierSource, P as canConfigureCatalog, _ as supplierTypeLabels, a as useSharedPageQuery, c as readAdminCatalogEditor, d as usesVersionedDemoBackend, g as supplierDirectory, h as openSupplierCatalogRecord, i as SearchableSelect, j as matchesSupplierFilters, l as normalizeAdminText, m as supplierPlaceOptions, n as openServiceSupplierDialog, o as openSharedAdminParameters, p as roleOf, r as saveSupplierCatalogRecord, s as querySharedScreen, t as Pagination, u as demoBackendRelease } from "./processor.mjs";
import { useId, useMemo, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
//#region src/adapters/web/sharedSupplierMasterEdit.js
var supplierMasterLogisticsFields = Object.freeze([
	"category",
	"line",
	"nationalizedIn",
	"nationalizationPlace",
	"linesPerHour"
]);
var codeFields = ["jdeCode", "shortCode"];
var supplierMasterBuyerFields = Object.freeze(["buyer", "authorizedBuyers"]);
var scopedSettings = [
	...supplierMasterLogisticsFields,
	...codeFields,
	...supplierMasterBuyerFields
];
var buyerName = (value) => String(value ?? "").trim();
var authorizedNames = (list, buyer) => [...new Set((Array.isArray(list) ? list : []).map(buyerName).filter((name) => name && name !== buyer))];
var hasMasterContract = (endpoint) => usesVersionedDemoBackend(endpoint) || demoBackendRelease(endpoint) >= 256;
var supplierEditableSettings = new Set(supplierMasterLogisticsFields.filter((field) => field !== "linesPerHour"));
var supplierMasterFormFields = [
	"label",
	"company",
	"jdeCode",
	"shortCode",
	"buyer",
	"authorizedBuyers",
	"importer",
	"category",
	"line",
	"creditDays",
	"paymentTerm",
	"active",
	...supplierMasterLogisticsFields
];
function supplierMasterSettingsPatch(endpoint, edit, draft) {
	if (!hasMasterContract(endpoint) || !draft?.id || draft.id !== edit?.original?.id) return null;
	const formValue = (record, field) => field === "authorizedBuyers" ? record[field] || [] : field === "active" ? record[field] ?? null : record[field] ?? "";
	const changed = supplierMasterFormFields.filter((field) => JSON.stringify(formValue(draft, field)) !== JSON.stringify(formValue(edit.original, field)));
	const editable = demoBackendRelease(endpoint) >= 256 ? new Set(scopedSettings) : supplierEditableSettings;
	if (!changed.length || changed.some((field) => !editable.has(field))) return null;
	if (!Number.isSafeInteger(edit.version)) throw Error("El catálogo todavía está comprobando la versión del proveedor. Vuelve a abrir la ficha.");
	return {
		expectedVersion: edit.version,
		item: {
			id: draft.id,
			...Object.fromEntries(changed.map((field) => [field, codeFields.includes(field) ? String(draft[field] ?? "").trim() : field === "buyer" ? buyerName(draft.buyer) : field === "authorizedBuyers" ? authorizedNames(draft.authorizedBuyers, buyerName(draft.buyer)) : draft[field] ?? ""]))
		}
	};
}
var temporary = (status) => status === void 0 || [
	408,
	429,
	500,
	502,
	503,
	504,
	546
].includes(status);
var workspaceHeaders = {
	"X-ATLAS-Workspace": "shared",
	"Content-Type": "application/json"
};
var scopeError = () => Object.assign(Error("Este cambio del maestro requiere una edición distinta. Tu captura sigue abierta."), { status: 422 });
function scopedFields(item) {
	const fields = scopedSettings.filter((field) => Object.hasOwn(item, field));
	if (typeof item.id !== "string" || !item.id.trim() || !fields.length || Object.keys(item).some((key) => key !== "id" && !fields.includes(key))) throw scopeError();
	if (!fields.every((field) => field === "authorizedBuyers" ? Array.isArray(item[field]) && item[field].every((name) => typeof name === "string" && name.trim()) : item[field] === null || typeof item[field] === "string" || field === "linesPerHour" && Number.isFinite(item[field]))) throw scopeError();
	return {
		id: item.id,
		...Object.fromEntries(fields.map((field) => [field, item[field]]))
	};
}
function openSharedSupplierMasterEdit(endpoint, fetchImpl = globalThis.fetch) {
	const captures = /* @__PURE__ */ new WeakMap();
	async function submit(body) {
		let response;
		try {
			response = await fetchImpl(endpoint + "/supplier-master-edit", {
				method: "POST",
				cache: "no-store",
				headers: workspaceHeaders,
				body,
				signal: AbortSignal.timeout(15e3)
			});
		} catch (cause) {
			throw Error("Se interrumpió la confirmación del maestro. Tu captura sigue abierta.", { cause });
		}
		const receipt = await response.json().catch(() => null);
		if (response.ok && receipt?.outOfScope === true) throw scopeError();
		if (response.ok && receipt?.busy === true) throw Object.assign(Error("El maestro se está actualizando. Tu captura sigue abierta."), { status: 503 });
		if (!response.ok) throw Object.assign(Error(receipt?.message || "No se pudo confirmar el cambio del maestro. Tu captura sigue abierta."), { status: response.status });
		if (!Number.isSafeInteger(receipt?.savedRevision) || receipt.savedRevision < 1) throw Error("Aún no se recibió la confirmación del maestro. Tu captura sigue abierta.");
		return receipt;
	}
	async function confirmedPage(item, role, version, revision) {
		const page = await querySharedScreen(endpoint, "administracion-catalogo", null, {
			params: {
				catalogo: "suppliers",
				role,
				registro: "supplierMasters:" + item.id,
				view: "edicion"
			},
			fetchImpl
		});
		const selected = page.data?.item;
		const currentVersion = hasMasterContract(endpoint) ? page.data?.supplierMasterVersion : page.data?.supplierCompanyVersion;
		if (page.status !== "ready" || page.revision < revision || selected?.catalog !== "supplierMasters" || selected?.record?.id !== item.id || !Number.isSafeInteger(currentVersion) || currentVersion <= version) throw Error("El catálogo todavía está actualizando el maestro.");
		return page;
	}
	return async function save({ payload, state, ui = state?.ui, capture, onProgress }) {
		const creating = payload?.expectedVersion === 0 && payload?.item?.id === void 0;
		const item = creating ? payload.item : scopedFields(payload?.item || {});
		const role = ui?.role;
		const actor = ui?.actor;
		if (!capture || typeof capture !== "object" || !role || !actor) throw Error("Abre la ficha del proveedor para guardar el cambio.");
		const captured = captures.get(capture) || {
			versions: /* @__PURE__ */ new Map(),
			attempts: /* @__PURE__ */ new Map()
		};
		captures.set(capture, captured);
		if (!captured.versions.has(item.id)) {
			const recorded = state?.supplierMasters?.find((record) => record.id === item.id);
			const version = payload.expectedVersion ?? (recorded && (recorded.version ?? 0));
			if (!Number.isSafeInteger(version) || version < 0) throw Error("No se pudo comprobar la versión del maestro. Vuelve a abrir la ficha.");
			captured.versions.set(item.id, version);
		}
		const expectedVersion = captured.versions.get(item.id);
		if (payload.expectedVersion !== void 0 && payload.expectedVersion !== expectedVersion) throw Error("La versión de la ficha cambió. Vuelve a abrir el maestro.");
		const change = {
			role,
			actor,
			payload: {
				item,
				expectedVersion
			}
		};
		const signature = JSON.stringify(change);
		const attempt = captured.attempts.get(signature) || { body: JSON.stringify({
			key: crypto.randomUUID(),
			...change
		}) };
		captured.attempts.set(signature, attempt);
		attempt.pending ||= (async () => {
			if (!attempt.receipt) {
				onProgress?.({ label: "Guardando el maestro de proveedor…" });
				try {
					attempt.receipt = await submit(attempt.body);
				} catch (error) {
					if (!temporary(error.status)) throw error;
					onProgress?.({ label: "Comprobando si se guardó el maestro…" });
					attempt.receipt = await submit(attempt.body);
				}
			}
			onProgress?.({ label: "Consultando el proveedor confirmado…" });
			try {
				const page = await confirmedPage(creating ? { id: attempt.receipt.supplierId } : item, role, expectedVersion, attempt.receipt.savedRevision);
				return {
					...attempt.receipt,
					page
				};
			} catch (cause) {
				throw Error("El cambio ya se guardó. Reintenta para actualizar la ficha del proveedor.", { cause });
			}
		})().finally(() => {
			attempt.pending = void 0;
		});
		return attempt.pending;
	};
}
//#endregion
//#region src/modules/administracion/AdminQueryStatus.jsx
function AdminQueryStatus({ query }) {
	return query.error || query.pending ? /* @__PURE__ */ jsxs("div", {
		role: query.error ? "alert" : "status",
		children: [
			query.error || "Estamos actualizando el catálogo.",
			" ",
			/* @__PURE__ */ jsx("button", {
				className: "btn",
				type: "button",
				onClick: query.retry,
				children: "Reintentar"
			})
		]
	}) : /* @__PURE__ */ jsxs("div", {
		role: "status",
		children: ["Consultando catálogo… ", /* @__PURE__ */ jsx("progress", { "aria-label": "Consultando catálogo" })]
	});
}
//#endregion
//#region src/modules/administracion/SupplierCatalog.jsx
var empty = {
	label: "",
	company: "",
	jdeCode: "",
	shortCode: "",
	buyer: "",
	authorizedBuyers: [],
	importer: "",
	category: "",
	line: "",
	creditDays: "",
	paymentTerm: "",
	nationalizedIn: "",
	nationalizationPlace: "",
	linesPerHour: "",
	active: true
};
var labels = [
	["label", "Proveedor"],
	["company", "Compañía"],
	["jdeCode", "Código JDE"],
	["shortCode", "Código corto"],
	["buyer", "Comprador principal"],
	["importer", "Importador"],
	["category", "Categoría"],
	["line", "Línea"],
	["creditDays", "Días de crédito"],
	["nationalizedIn", "Nacionalizado en"],
	["nationalizationPlace", "Lugar de nacionalización"],
	["linesPerHour", "Líneas por hora"]
];
function newSupplier(api) {
	const firstCompany = (api.state.catalogs?.companies || []).find((row) => row.active !== false)?.label;
	return {
		...empty,
		company: api.state.privateData?.enabled ? "" : firstCompany || ""
	};
}
function SupplierCatalog({ api, closeCreate, onCreated, initialType, initialSupplier = "" }) {
	const [draft, setDraft] = useState(() => closeCreate ? newSupplier(api) : null), [error, setError] = useState(""), [query, setQuery] = useState(initialSupplier), [page, setPage] = useState(1);
	const [type, setType] = useState(initialType || ""), [code, setCode] = useState(""), [scope, setScope] = useState("");
	const [editorContext, setEditorContext] = useState(null);
	const [masterEdit, setMasterEdit] = useState(null);
	const [saving, setSaving] = useState(false);
	const endpoint = api.adminEndpoint, role = roleOf(api.state);
	const saveSupplierParameter = useMemo(() => openSharedAdminParameters(endpoint), [endpoint]);
	const saveMasterRecord = useMemo(() => openSharedSupplierMasterEdit(endpoint), [endpoint]);
	const remote = useSharedPageQuery(closeCreate ? void 0 : endpoint, "administracion-catalogo", {
		catalogo: "suppliers",
		role,
		page,
		type,
		query,
		code,
		scope
	});
	const displayState = remote.data?.context || api.state;
	const localApi = {
		...api,
		command: async (...args) => {
			const result = await api.command(...args);
			if (endpoint && result !== false) remote.retry();
			return result;
		}
	};
	const buyersHelpId = useId();
	const catalog = (key, state = editorContext || api.state) => (state.catalogs?.[key] || []).filter((row) => row.active !== false).map((row) => row.label);
	const allowed = canConfigureCatalog(api.state, "supplierMasters");
	const serviceAllowed = canConfigureCatalog(api.state, "serviceSuppliers");
	const choices = (key) => ({
		company: catalog("companies"),
		buyer: catalog("buyers"),
		importer: catalog("importers"),
		nationalizedIn: catalog("nationalizedIn"),
		nationalizationPlace: supplierPlaceOptions(editorContext || api.state, draft?.nationalizedIn),
		category: catalog("categories").length ? catalog("categories") : void 0,
		line: catalog("lines").length ? catalog("lines") : void 0
	})[key];
	function changeMasterField(key, value) {
		const next = {
			...draft,
			[key]: value
		};
		if (key === "nationalizedIn" && next.nationalizationPlace && !supplierPlaceOptions(editorContext || api.state, value).includes(next.nationalizationPlace)) next.nationalizationPlace = "";
		setDraft(next);
	}
	function closeEditor() {
		if (closeCreate) {
			closeCreate();
			return;
		}
		setDraft(null);
		setEditorContext(null);
		setMasterEdit(null);
		setError("");
	}
	async function save(event) {
		event.preventDefault();
		if (saving) return;
		setSaving(true);
		setError("");
		try {
			if (draft.nationalizationPlace && !choices("nationalizationPlace").includes(draft.nationalizationPlace)) throw Error("Selecciona un lugar configurado para la modalidad de nacionalización.");
			const original = masterEdit?.original;
			if (original && masterEdit.saveStatus && draft.active !== original.active && Object.keys(draft).every((key) => key === "active" || JSON.stringify(draft[key]) === JSON.stringify(original[key]))) {
				await api.withDataProgress("Guardando maestro de proveedor…", () => masterEdit.saveStatus(draft.active));
				closeEditor();
				api.notify("Proveedor guardado.");
				return;
			}
			let confirmed;
			const payload = endpoint && !draft.id ? {
				item: draft,
				expectedVersion: 0
			} : supplierMasterSettingsPatch(endpoint, masterEdit, draft);
			if (payload) {
				confirmed = await api.withDataProgress("Guardando maestro de proveedor…", () => saveMasterRecord({
					payload,
					ui: {
						role,
						actor: api.state.ui.actor
					},
					capture: masterEdit || draft
				}));
				if (!closeCreate) remote.retry();
			} else if (await localApi.command("ADMIN_SAVE_SUPPLIER_MASTER", { item: draft }) === false) return;
			if (!draft.id && onCreated) {
				const saved = confirmed?.page?.data?.item?.record || draft;
				if (saved.active !== false) onCreated(saved);
			}
			closeEditor();
			api.notify("Maestro de proveedor guardado en la sesión.");
		} catch (cause) {
			setError(cause.message);
		} finally {
			setSaving(false);
		}
	}
	async function withEditor(entry, handle) {
		try {
			if (!endpoint) return handle(entry, api.state);
			const key = entry && entry.catalog + ":" + (entry.record.id || entry.record.label);
			const editor = await api.withDataProgress("Consultando proveedor…", () => readAdminCatalogEditor(endpoint, "suppliers", role, key));
			return handle(editor.item, editor.context, editor.supplierCompanyVersion, editor.supplierCatalogWrite, editor.supplierMasterVersion);
		} catch (cause) {
			setError(cause.message);
		}
	}
	function editRecord(entry, base = false) {
		return withEditor(entry, (item, state, version, parameterWrite) => {
			const catalog = base ? "suppliers" : item.catalog;
			const record = base ? item.baseRecord : item.record;
			return openSupplierCatalogRecord(localApi, catalog, record, parameterWrite && saveSupplierCatalogRecord(endpoint, api, catalog, record, remote.retry));
		});
	}
	function editMaster(entry) {
		return withEditor(entry, (item, state, _companyVersion, _parameterWrite, masterVersion) => {
			setEditorContext(state);
			const base = item?.baseRecord;
			const original = item && {
				...item.record,
				authorizedBuyers: [...item.record.authorizedBuyers || []],
				active: base?.active === false ? false : item.record.active
			};
			const saveBase = endpoint && _parameterWrite && base && item.record.active !== false && saveSupplierCatalogRecord(endpoint, api, "suppliers", base, remote.retry);
			setMasterEdit(item ? {
				original,
				version: masterVersion,
				saveStatus: saveBase && ((active) => saveBase({
					...base,
					active
				}))
			} : null);
			setDraft(original || newSupplier({ state }));
			setError("");
		});
	}
	function editCompanies(row, state, version) {
		const current = row.associatedCompanies || (row.company ? [row.company] : []);
		api.openDialog({
			title: `Compañías de ${row.label}`,
			submitLabel: "Guardar",
			description: [row.jdeCode, row.paymentTerm].filter(Boolean).join(" · "),
			render: ({ values, setValues }) => /* @__PURE__ */ jsxs("section", {
				className: "atlas-company-picker",
				children: [
					/* @__PURE__ */ jsx("h3", { children: "Compañías del catálogo" }),
					/* @__PURE__ */ jsx("div", { children: catalog("companies", state).map((company) => /* @__PURE__ */ jsxs("label", { children: [/* @__PURE__ */ jsx("input", {
						type: "checkbox",
						checked: (values.companies ?? current).includes(company),
						onChange: (event) => {
							const checked = event.target.checked;
							setValues((previous) => {
								const selected = previous.companies ?? current;
								return {
									...previous,
									companies: checked ? [...selected, company] : selected.filter((name) => name !== company)
								};
							});
						}
					}), company] }, company)) }),
					/* @__PURE__ */ jsx("p", { children: "Cada compañía tiene su propio estado de cuenta. Si aún no tiene movimientos, aparecerá con saldo cero." })
				]
			}),
			onSubmit: async (values) => {
				const type = "ADMIN_SAVE_SUPPLIER_COMPANIES";
				const payload = {
					supplierId: row.id,
					companies: values.companies ?? current
				};
				if (!Number.isSafeInteger(version)) return localApi.command(type, payload);
				await saveSupplierParameter({
					type,
					payload: {
						...payload,
						expected: version
					},
					role,
					actor: api.state.ui.actor
				});
				remote.retry();
				return true;
			}
		});
	}
	const rows = endpoint ? [] : supplierDirectory(api.state).filter(({ record, type: supplierType, catalog }) => canConfigureCatalog(api.state, catalog) && (!type || type === supplierType) && matchesSupplierFilters(record.label, [record.jdeCode, record.shortCode].filter(Boolean).join(" "), query, code) && normalizeAdminText([record.company, record.buyer].join(" ")).includes(normalizeAdminText(scope)));
	function addProvider() {
		if (!serviceAllowed || type === "merchandise") return editMaster();
		if (type === "service") return openServiceSupplierDialog(localApi, void 0, remote.retry);
		const options = Object.entries(supplierTypeLabels).map(([value, label]) => ({
			value,
			label
		}));
		api.openDialog({
			title: "Agregar proveedor",
			fields: [{
				name: "type",
				label: "Tipo de proveedor",
				type: "select",
				required: true,
				value: "merchandise",
				options
			}],
			submitLabel: "Continuar",
			onSubmit: (values) => values.type === "service" ? openServiceSupplierDialog(localApi, void 0, remote.retry) : editMaster()
		});
	}
	if (!allowed) return /* @__PURE__ */ jsx("p", { children: "Solo consulta del maestro de proveedores." });
	const count = endpoint ? remote.data?.total || 0 : rows.length;
	const pages = remote.data?.pages ?? Math.max(1, Math.ceil(count / 25)), current = remote.data?.page ?? Math.min(page, pages);
	const visible = endpoint ? remote.data?.rows || [] : rows.slice((current - 1) * 25, current * 25);
	if (draft) return /* @__PURE__ */ jsxs("section", {
		className: closeCreate ? "supplier-master-create" : "card admin-catalog",
		children: [!closeCreate && /* @__PURE__ */ jsxs(Fragment, { children: [
			/* @__PURE__ */ jsx("button", {
				className: "btn",
				disabled: saving,
				onClick: closeEditor,
				children: "← Volver a proveedores"
			}),
			/* @__PURE__ */ jsx("h2", { children: draft.id ? "Editar proveedor" : "Agregar proveedor" }),
			/* @__PURE__ */ jsx("p", {
				className: "muted",
				children: draft.label || "Nuevo proveedor"
			})
		] }), /* @__PURE__ */ jsxs("form", {
			onSubmit: save,
			className: "admin-supplier-form",
			children: [
				[
					["Datos generales", [
						"label",
						"company",
						"jdeCode",
						"shortCode",
						"category",
						"line"
					]],
					["Responsables", ["buyer", "importer"]],
					["Condiciones y logística", [
						"creditDays",
						"nationalizedIn",
						"nationalizationPlace",
						"linesPerHour"
					]]
				].map(([heading, keys]) => /* @__PURE__ */ jsxs("fieldset", { children: [/* @__PURE__ */ jsx("legend", { children: heading }), /* @__PURE__ */ jsxs("div", {
					className: "admin-form-grid",
					children: [
						labels.filter(([key]) => keys.includes(key)).map(([key, label]) => /* @__PURE__ */ jsxs("label", { children: [/* @__PURE__ */ jsx("span", {
							className: "label",
							children: label
						}), choices(key) ? /* @__PURE__ */ jsxs(SearchableSelect, {
							className: "field",
							"aria-label": `Maestro ${label}`,
							disabled: key === "nationalizationPlace" && !draft.nationalizedIn,
							value: draft[key] ?? "",
							onChange: (event) => changeMasterField(key, event.target.value),
							children: [/* @__PURE__ */ jsx("option", {
								value: "",
								children: "Por confirmar"
							}), [...new Set([...choices(key), ...draft[key] && key !== "nationalizationPlace" ? [draft[key]] : []])].map((value) => /* @__PURE__ */ jsx("option", { children: value }, value))]
						}) : /* @__PURE__ */ jsx("input", {
							className: "field",
							"aria-label": `Maestro ${label}`,
							type: ["creditDays", "linesPerHour"].includes(key) ? "number" : "text",
							step: key === "linesPerHour" ? "any" : void 0,
							min: ["creditDays", "linesPerHour"].includes(key) ? 0 : void 0,
							value: draft[key] ?? "",
							onChange: (event) => setDraft({
								...draft,
								[key]: event.target.value
							})
						})] }, key)),
						heading === "Datos generales" && /* @__PURE__ */ jsx(Fragment, { children: /* @__PURE__ */ jsxs("label", { children: [/* @__PURE__ */ jsx("span", {
							className: "label",
							children: "Estado"
						}), /* @__PURE__ */ jsxs(SearchableSelect, {
							className: "field",
							"aria-label": "Estado del maestro",
							value: draft.active == null ? "" : String(draft.active),
							onChange: (event) => setDraft({
								...draft,
								active: event.target.value === "" ? null : event.target.value === "true"
							}),
							children: [
								(draft.source?.kind === "AIRTABLE_SNAPSHOT" || isOfficialSupplierSource(draft.source)) && /* @__PURE__ */ jsx("option", {
									value: "",
									children: "Por confirmar"
								}),
								/* @__PURE__ */ jsx("option", {
									value: "true",
									children: "Activo"
								}),
								/* @__PURE__ */ jsx("option", {
									value: "false",
									children: "Inactivo"
								})
							]
						})] }) }),
						heading === "Responsables" && /* @__PURE__ */ jsx("div", {
							className: "admin-wide",
							children: /* @__PURE__ */ jsxs("label", { children: [
								/* @__PURE__ */ jsx("span", {
									className: "label",
									children: "Otros compradores autorizados"
								}),
								/* @__PURE__ */ jsx(SearchableSelect, {
									className: "field",
									multiple: true,
									"aria-label": "Otros compradores autorizados",
									"aria-describedby": buyersHelpId,
									value: draft.authorizedBuyers || [],
									onChange: (event) => setDraft({
										...draft,
										authorizedBuyers: [...event.target.selectedOptions].map((option) => option.value)
									}),
									children: catalog("buyers").filter((value) => value !== draft.buyer).map((value) => /* @__PURE__ */ jsx("option", { children: value }, value))
								}),
								/* @__PURE__ */ jsx("small", {
									id: buyersHelpId,
									className: "muted",
									children: "Escribe para filtrar y selecciona los compradores que correspondan."
								})
							] })
						})
					]
				})] }, heading)),
				error && /* @__PURE__ */ jsx("p", {
					role: "alert",
					className: "v18-error",
					children: error
				}),
				/* @__PURE__ */ jsxs("div", {
					className: "admin-form-actions",
					children: [/* @__PURE__ */ jsx("button", {
						className: "btn",
						type: "button",
						disabled: saving,
						onClick: closeEditor,
						children: "Cancelar"
					}), /* @__PURE__ */ jsx("button", {
						className: "btn primary",
						type: "submit",
						disabled: saving,
						children: saving ? "Guardando…" : "Guardar maestro"
					})]
				})
			]
		})]
	});
	return /* @__PURE__ */ jsxs("section", {
		className: "card v18-list-card",
		children: [
			/* @__PURE__ */ jsxs("div", {
				className: "v18-section-head",
				children: [/* @__PURE__ */ jsx("h3", { children: "Catálogo de proveedores" }), /* @__PURE__ */ jsx("button", {
					className: "btn primary",
					onClick: addProvider,
					children: "+ Agregar proveedor"
				})]
			}),
			displayState.privateData?.enabled && type !== "service" && /* @__PURE__ */ jsx("p", { children: "La fuente no indica compañía ni comprador principal. Puedes registrar las compañías asociadas desde el maestro." }),
			/* @__PURE__ */ jsxs("div", {
				className: "admin-filters",
				children: [
					/* @__PURE__ */ jsxs("label", { children: ["Nombre del proveedor", /* @__PURE__ */ jsx("input", {
						className: "field",
						value: query,
						onChange: (event) => {
							setQuery(event.target.value);
							setPage(1);
						}
					})] }),
					/* @__PURE__ */ jsxs("label", { children: ["Código de proveedor", /* @__PURE__ */ jsx("input", {
						className: "field",
						value: code,
						onChange: (event) => {
							setCode(event.target.value);
							setPage(1);
						}
					})] }),
					/* @__PURE__ */ jsxs("label", { children: ["Compañía o comprador", /* @__PURE__ */ jsx("input", {
						className: "field",
						value: scope,
						onChange: (event) => {
							setScope(event.target.value);
							setPage(1);
						}
					})] }),
					/* @__PURE__ */ jsxs("label", { children: ["Tipo", /* @__PURE__ */ jsxs(SearchableSelect, {
						className: "field",
						"aria-label": "Tipo de proveedor",
						value: type,
						onChange: (event) => {
							setType(event.target.value);
							setPage(1);
						},
						children: [/* @__PURE__ */ jsx("option", {
							value: "",
							children: "Todos"
						}), Object.entries(supplierTypeLabels).filter(([value]) => value !== "service" || serviceAllowed).map(([value, label]) => /* @__PURE__ */ jsx("option", {
							value,
							children: label
						}, value))]
					})] }),
					(query || code || scope || type) && /* @__PURE__ */ jsx("button", {
						className: "btn",
						type: "button",
						onClick: () => {
							setQuery("");
							setCode("");
							setScope("");
							setType("");
							setPage(1);
						},
						children: "Limpiar"
					})
				]
			}),
			error && /* @__PURE__ */ jsx("p", {
				role: "alert",
				className: "v18-error",
				children: error
			}),
			/* @__PURE__ */ jsx("div", {
				className: "v18-table-scroll",
				tabIndex: 0,
				role: "region",
				"aria-label": "Catálogo de proveedores",
				children: /* @__PURE__ */ jsxs("table", {
					className: "grid",
					children: [/* @__PURE__ */ jsx("thead", { children: /* @__PURE__ */ jsx("tr", { children: [
						"Proveedor / compañía",
						"Tipo",
						"JDE / corto",
						"Compradores",
						"Importador",
						"Categoría / línea",
						"Crédito / pago",
						"Nacionalización",
						"Tasa de salida (líneas/hora)",
						"Estado",
						"Acción"
					].map((label) => /* @__PURE__ */ jsx("th", { children: label }, label)) }) }), /* @__PURE__ */ jsxs("tbody", { children: [visible.map((entry) => {
						const { record: row, baseRecord, type: supplierType, catalog: source, enabled, paymentCondition } = entry;
						const master = source === "supplierMasters";
						return /* @__PURE__ */ jsxs("tr", { children: [
							/* @__PURE__ */ jsxs("td", { children: [row.label, master && /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx("br", {}), row.associatedCompanies?.length ? row.associatedCompanies.join(" · ") : row.company || "Sin compañía en la fuente"] })] }),
							/* @__PURE__ */ jsx("td", { children: supplierTypeLabels[supplierType] }),
							master ? /* @__PURE__ */ jsxs(Fragment, { children: [
								/* @__PURE__ */ jsxs("td", { children: [
									row.jdeCode || "Por confirmar",
									/* @__PURE__ */ jsx("br", {}),
									row.shortCode || "—"
								] }),
								/* @__PURE__ */ jsx("td", { children: [row.buyer, ...row.authorizedBuyers || []].filter(Boolean).join(" · ") || "—" }),
								/* @__PURE__ */ jsx("td", { children: row.importer || "Por confirmar" }),
								/* @__PURE__ */ jsxs("td", { children: [
									row.category || "—",
									" / ",
									row.line || "—"
								] }),
								/* @__PURE__ */ jsxs("td", { children: [
									row.creditDays == null ? "Por confirmar" : `${row.creditDays} días`,
									/* @__PURE__ */ jsx("br", {}),
									(endpoint ? paymentCondition : supplierPaymentCondition(api.state, {
										supplier: row.label,
										supplierMasterId: row.id
									})?.label) || "Por confirmar"
								] }),
								/* @__PURE__ */ jsx("td", { children: [row.nationalizedIn, row.nationalizationPlace].filter(Boolean).join(" · ") || "Por confirmar" }),
								/* @__PURE__ */ jsx("td", { children: row.linesPerHour ?? "Por confirmar" })
							] }) : Array.from({ length: 7 }, (_, index) => /* @__PURE__ */ jsx("td", { children: "—" }, index)),
							/* @__PURE__ */ jsx("td", { children: !enabled ? "Inactivo" : row.active == null ? "Por confirmar" : "Activo" }),
							/* @__PURE__ */ jsx("td", { children: master ? /* @__PURE__ */ jsxs(Fragment, { children: [
								/* @__PURE__ */ jsx("button", {
									className: "btn",
									"aria-label": `Editar maestro de ${row.label} · ${row.company || "Compañía por confirmar"}`,
									onClick: () => editMaster(entry),
									children: "Editar maestro"
								}),
								" ",
								/* @__PURE__ */ jsx("button", {
									className: "btn",
									"aria-label": `Compañías de ${row.label}`,
									onClick: () => withEditor(entry, (item, state, version) => editCompanies(item.record, state, version)),
									children: "Compañías"
								}),
								" ",
								baseRecord && /* @__PURE__ */ jsx("button", {
									className: "btn",
									onClick: () => editRecord(entry, true),
									children: "Editar registro"
								})
							] }) : /* @__PURE__ */ jsx("button", {
								className: "btn",
								"aria-label": `Editar ${row.label}`,
								onClick: () => editRecord(entry),
								children: "Editar"
							}) })
						] }, `${source}:${row.id || row.label}`);
					}), !visible.length && /* @__PURE__ */ jsx("tr", { children: /* @__PURE__ */ jsx("td", {
						colSpan: 11,
						children: endpoint && !remote.data ? /* @__PURE__ */ jsx(AdminQueryStatus, { query: remote }) : query || code || scope || type ? "No hay proveedores con estos filtros." : "No hay proveedores registrados."
					}) })] })]
				})
			}),
			/* @__PURE__ */ jsx(Pagination, {
				label: "Páginas de proveedores",
				page: current,
				pages,
				onPage: setPage,
				summary: /* @__PURE__ */ jsxs(Fragment, { children: [count, " proveedores"] })
			})
		]
	});
}
//#endregion
export { SupplierCatalog as default };
