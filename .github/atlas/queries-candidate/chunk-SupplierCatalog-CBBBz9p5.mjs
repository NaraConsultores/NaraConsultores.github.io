import { a as supplierTypeLabels, d as canConfigureCatalog, i as supplierDirectory, n as SearchableSelect, o as matchesSupplierFilters, r as openSupplierCatalogRecord, s as supplierPaymentCondition, t as normalizeAdminText } from "./processor.mjs";
import { useId, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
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
	const buyersHelpId = useId();
	const catalog = (key) => (api.state.catalogs?.[key] || []).filter((row) => row.active !== false).map((row) => row.label);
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
		setError("");
	}
	async function save(event) {
		event.preventDefault();
		try {
			if (await api.command("ADMIN_SAVE_SUPPLIER_MASTER", { item: draft }) !== false) {
				closeEditor();
				api.notify("Maestro de proveedor guardado en la sesión.");
			}
		} catch (cause) {
			setError(cause.message);
		}
	}
	function editCompanies(row) {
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
						children: catalog("companies").map((company) => /* @__PURE__ */ jsx("option", { children: company }, company))
					}),
					/* @__PURE__ */ jsx("small", { children: "Sin selección, se ofrecen todas las compañías." })
				]
			}),
			onSubmit: (values) => api.command("ADMIN_SAVE_SUPPLIER_COMPANIES", {
				supplierId: row.id,
				companies: values.companies ?? current
			})
		});
	}
	const rows = supplierDirectory(api.state).filter(({ record, type: supplierType, catalog }) => canConfigureCatalog(api.state, catalog) && (!type || type === supplierType) && matchesSupplierFilters(record.label, [record.jdeCode, record.shortCode].filter(Boolean).join(" "), query, code) && normalizeAdminText([record.company, record.buyer].join(" ")).includes(normalizeAdminText(scope)));
	function addProvider() {
		if (!serviceAllowed || type === "merchandise") {
			setDraft(newSupplier(api));
			setError("");
			return;
		}
		if (type === "service") return openSupplierCatalogRecord(api, "serviceSuppliers");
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
				if (values.type === "service") openSupplierCatalogRecord(api, "serviceSuppliers");
				else {
					setDraft(newSupplier(api));
					setError("");
				}
			}
		});
	}
	if (!allowed) return /* @__PURE__ */ jsx("p", { children: "Solo consulta del maestro de proveedores." });
	const pages = Math.max(1, Math.ceil(rows.length / 25)), current = Math.min(page, pages), visible = rows.slice((current - 1) * 25, current * 25);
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
			api.state.privateData?.enabled && type !== "service" && /* @__PURE__ */ jsx("p", { children: "La fuente no indica compañía ni comprador principal. Puedes registrar las compañías asociadas desde el maestro." }),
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
					].map((label) => /* @__PURE__ */ jsx("th", { children: label }, label)) }) }), /* @__PURE__ */ jsxs("tbody", { children: [visible.map(({ record: row, baseRecord, type: supplierType, catalog: source, enabled }) => {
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
									supplierPaymentCondition(api.state, {
										supplier: row.label,
										supplierMasterId: row.id
									})?.label || "Por confirmar"
								] }),
								/* @__PURE__ */ jsx("td", { children: [row.nationalizedIn, row.nationalizationPlace].filter(Boolean).join(" · ") || "Por confirmar" }),
								/* @__PURE__ */ jsx("td", { children: row.linesPerHour ?? "Por confirmar" })
							] }) : Array.from({ length: 7 }, (_, index) => /* @__PURE__ */ jsx("td", { children: "—" }, index)),
							/* @__PURE__ */ jsx("td", { children: !enabled ? "Inactivo" : row.active == null ? "Por confirmar" : "Activo" }),
							/* @__PURE__ */ jsx("td", { children: master ? /* @__PURE__ */ jsxs(Fragment, { children: [
								/* @__PURE__ */ jsx("button", {
									className: "btn",
									"aria-label": `Editar maestro de ${row.label} · ${row.company || "Compañía por confirmar"}`,
									onClick: () => {
										setDraft({
											...row,
											authorizedBuyers: [...row.authorizedBuyers || []]
										});
										setError("");
									},
									children: "Editar maestro"
								}),
								" ",
								/* @__PURE__ */ jsx("button", {
									className: "btn",
									"aria-label": `Compañías de ${row.label}`,
									onClick: () => editCompanies(row),
									children: "Compañías"
								}),
								" ",
								baseRecord && /* @__PURE__ */ jsx("button", {
									className: "btn",
									onClick: () => openSupplierCatalogRecord(api, "suppliers", baseRecord),
									children: "Editar registro"
								})
							] }) : /* @__PURE__ */ jsx("button", {
								className: "btn",
								"aria-label": `Editar ${row.label}`,
								onClick: () => openSupplierCatalogRecord(api, source, row),
								children: "Editar"
							}) })
						] }, `${source}:${row.id || row.label}`);
					}), !rows.length && /* @__PURE__ */ jsx("tr", { children: /* @__PURE__ */ jsx("td", {
						colSpan: 11,
						children: query || code || scope || type ? "No hay proveedores con estos filtros." : "No hay proveedores registrados."
					}) })] })]
				})
			}),
			/* @__PURE__ */ jsxs("div", {
				className: "admin-pagination",
				children: [/* @__PURE__ */ jsxs("span", { children: [rows.length, " proveedores"] }), /* @__PURE__ */ jsxs("div", { children: [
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
