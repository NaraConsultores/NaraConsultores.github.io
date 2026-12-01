import { a as roleOf, c as supplierTypeLabels, i as readAdminCatalogEditor, l as matchesSupplierFilters, m as canConfigureCatalog, n as SearchableSelect, o as openSupplierCatalogRecord, r as normalizeAdminText, s as supplierDirectory, t as useSharedPageQuery, u as supplierPaymentCondition } from "./processor.mjs";
import { useId, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
//#region src/modules/administracion/AdminQueryStatus.jsx
function AdminQueryStatus({ query }) {
	return query.error || query.pending ? /* @__PURE__ */ jsxs("div", {
		role: "alert",
		children: [
			query.error || "Supabase está actualizando el catálogo.",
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
function SupplierCatalog({ api, closeCreate, initialType }) {
	const [draft, setDraft] = useState(() => closeCreate ? newSupplier(api) : null), [error, setError] = useState(""), [query, setQuery] = useState(""), [page, setPage] = useState(1);
	const [type, setType] = useState(initialType || ""), [code, setCode] = useState(""), [scope, setScope] = useState("");
	const [editorContext, setEditorContext] = useState(null);
	const endpoint = closeCreate ? void 0 : api.adminEndpoint, role = roleOf(api.state);
	const remote = useSharedPageQuery(endpoint, "administracion-catalogo", {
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
		nationalizationPlace: catalog("supplierNationalizationPlaces").length ? catalog("supplierNationalizationPlaces") : catalog("nationalizationPlaces"),
		category: catalog("categories").length ? catalog("categories") : void 0,
		line: catalog("lines").length ? catalog("lines") : void 0
	})[key];
	function closeEditor() {
		if (closeCreate) {
			closeCreate();
			return;
		}
		setDraft(null);
		setEditorContext(null);
		setError("");
	}
	async function save(event) {
		event.preventDefault();
		try {
			if (await localApi.command("ADMIN_SAVE_SUPPLIER_MASTER", { item: draft }) !== false) {
				closeEditor();
				api.notify("Maestro de proveedor guardado en la sesión.");
			}
		} catch (cause) {
			setError(cause.message);
		}
	}
	async function withEditor(entry, handle) {
		try {
			if (!endpoint) return handle(entry, api.state);
			const key = entry && entry.catalog + ":" + (entry.record.id || entry.record.label);
			const editor = await api.withDataProgress("Consultando proveedor…", () => readAdminCatalogEditor(endpoint, "suppliers", role, key));
			return handle(editor.item, editor.context);
		} catch (cause) {
			setError(cause.message);
		}
	}
	function editMaster(entry) {
		return withEditor(entry, (item, state) => {
			setEditorContext(state);
			setDraft(item ? {
				...item.record,
				authorizedBuyers: [...item.record.authorizedBuyers || []]
			} : newSupplier({ state }));
			setError("");
		});
	}
	function editCompanies(row, state) {
		const current = row.associatedCompanies || (row.company ? [row.company] : []);
		api.openDialog({
			title: `Compañías de ${row.label}`,
			submitLabel: "Guardar",
			render: ({ values, setValues }) => /* @__PURE__ */ jsxs("label", {
				className: "label",
				children: [
					"Compañías asociadas",
					/* @__PURE__ */ jsx(SearchableSelect, {
						className: "field",
						multiple: true,
						"aria-label": "Compañías asociadas",
						value: values.companies ?? current,
						onChange: (event) => setValues((previous) => ({
							...previous,
							companies: [...event.target.selectedOptions].map((option) => option.value)
						})),
						children: catalog("companies", state).map((company) => /* @__PURE__ */ jsx("option", { children: company }, company))
					}),
					/* @__PURE__ */ jsx("small", { children: "Sin selección, se ofrecen todas las compañías." })
				]
			}),
			onSubmit: (values) => localApi.command("ADMIN_SAVE_SUPPLIER_COMPANIES", {
				supplierId: row.id,
				companies: values.companies ?? current
			})
		});
	}
	const rows = endpoint ? [] : supplierDirectory(api.state).filter(({ record, type: supplierType, catalog }) => canConfigureCatalog(api.state, catalog) && (!type || type === supplierType) && matchesSupplierFilters(record.label, [record.jdeCode, record.shortCode].filter(Boolean).join(" "), query, code) && normalizeAdminText([record.company, record.buyer].join(" ")).includes(normalizeAdminText(scope)));
	function addProvider() {
		if (!serviceAllowed || type === "merchandise") return editMaster();
		if (type === "service") return openSupplierCatalogRecord(localApi, "serviceSuppliers");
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
			onSubmit: (values) => {
				if (values.type === "service") openSupplierCatalogRecord(localApi, "serviceSuppliers");
				else return editMaster();
			}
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
							value: draft[key] ?? "",
							onChange: (event) => setDraft({
								...draft,
								[key]: event.target.value
							}),
							children: [/* @__PURE__ */ jsx("option", {
								value: "",
								children: "Por confirmar"
							}), [...new Set([...choices(key), ...draft[key] ? [draft[key]] : []])].map((value) => /* @__PURE__ */ jsx("option", { children: value }, value))]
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
								draft.source?.kind === "AIRTABLE_SNAPSHOT" && /* @__PURE__ */ jsx("option", {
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
						onClick: closeEditor,
						children: "Cancelar"
					}), /* @__PURE__ */ jsx("button", {
						className: "btn primary",
						type: "submit",
						children: "Guardar maestro"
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
							/* @__PURE__ */ jsxs("td", { children: [row.label, master && /* @__PURE__ */ jsxs(Fragment, { children: [
								/* @__PURE__ */ jsx("br", {}),
								row.company || "Sin compañía en la fuente",
								row.associatedCompanies?.length > 0 && /* @__PURE__ */ jsx("div", { children: row.associatedCompanies.join(" · ") })
							] })] }),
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
									onClick: () => withEditor(entry, (item, state) => editCompanies(item.record, state)),
									children: "Compañías"
								}),
								" ",
								baseRecord && /* @__PURE__ */ jsx("button", {
									className: "btn",
									onClick: () => withEditor(entry, (item) => openSupplierCatalogRecord(localApi, "suppliers", item.baseRecord)),
									children: "Editar registro"
								})
							] }) : /* @__PURE__ */ jsx("button", {
								className: "btn",
								"aria-label": `Editar ${row.label}`,
								onClick: () => withEditor(entry, (item) => openSupplierCatalogRecord(localApi, source, item.record)),
								children: "Editar"
							}) })
						] }, `${source}:${row.id || row.label}`);
					}), !visible.length && /* @__PURE__ */ jsx("tr", { children: /* @__PURE__ */ jsx("td", {
						colSpan: 11,
						children: endpoint && !remote.data ? /* @__PURE__ */ jsx(AdminQueryStatus, { query: remote }) : query || code || scope || type ? "No hay proveedores con estos filtros." : "No hay proveedores registrados."
					}) })] })]
				})
			}),
			/* @__PURE__ */ jsxs("div", {
				className: "admin-pagination",
				children: [/* @__PURE__ */ jsxs("span", { children: [count, " proveedores"] }), /* @__PURE__ */ jsxs("div", { children: [
					/* @__PURE__ */ jsx("button", {
						className: "btn",
						disabled: current <= 1,
						onClick: () => setPage(current - 1),
						children: "Anterior"
					}),
					/* @__PURE__ */ jsxs("span", { children: [
						"Página ",
						current,
						" de ",
						pages
					] }),
					/* @__PURE__ */ jsx("button", {
						className: "btn",
						disabled: current >= pages,
						onClick: () => setPage(current + 1),
						children: "Siguiente"
					})
				] })]
			})
		]
	});
}
//#endregion
export { SupplierCatalog as default };
