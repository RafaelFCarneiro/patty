window.PATTY.definePage('categories', function () {
const ACTIONS = {
    click: {
        'toggle-category-form': () => toggleAddCategoryForm(),
        'set-kind': (button) => setCategoryKind(button.dataset.kind),
        'toggle-node': (button) => toggleCategoryNode(button),
        'add-subcategory': (button) => toggleAddSubcatForm(button, true),
        'save-subcategory': (button) => saveSubcategory(button),
        'cancel-subcategory': (button) => toggleAddSubcatForm(button),
        'delete-category': (button) => handleDeleteCategory(button.dataset.name),
        'delete-subcategory': (button) => handleDeleteSubcategory(button.dataset.name),
    },
    keydown: { 'name-subcategory': (input, event) => handleSubcatKeyDown(event, input) },
    submit: { 'create-category': (_form, event) => handleCreateCategory(event) },
};
window.onAppDataChanged = handleAppDataChanged;

const TRANSLATIONS = {
    en: {
        page_title: "Category Tree",
        page_subtitle: "Manage the categories and sub-categories used in your transactions",
        panel_title: "Directory Structure",
        btn_new_category: "New Category",
        label_category_name: "Category Name",
        placeholder_category_name: "e.g. Groceries, Leisure",
        label_entry_type: "Entry Type",
        kind_expense: "Expense",
        kind_income: "Income",
        kind_both: "Both",
        btn_save: "Save",
        btn_cancel: "Cancel",
        column_income: "Income",
        column_expense: "Expenses",
        empty_income: "No income categories.",
        empty_expense: "No expense categories.",
        no_subcategories: "No sub-categories",
        title_toggle: "Collapse / expand",
        title_add_subcategory: "Add sub-category",
        title_delete_category: "Delete category",
        title_delete_subcategory: "Delete sub-category",
        placeholder_subcategory: "New sub-category...",
        toast_load_error: "Could not load the categories.",
        toast_subcategory_name_required: "Type the sub-category name.",
        toast_category_created: 'Category "{name}" created!',
        toast_subcategory_created: 'Sub-category "{name}" added!',
        toast_category_deleted: 'Category "{name}" deleted!',
        toast_subcategory_deleted: 'Sub-category "{name}" deleted!',
        error_create_category_fallback: "The server did not create the category.",
        error_create_subcategory_fallback: "The server did not create the sub-category.",
        error_delete_category_fallback: "The server did not delete the category.",
        error_delete_subcategory_fallback: "The server did not delete the sub-category.",
        error_default_read_only: "Default categories can't be deleted; create your own instead.",
        error_ambiguous_subcategory: 'Several sub-categories match "{name}" ({candidates}), so the server cannot tell which one to delete.',
        error_unknown_category: 'Category "{name}" no longer exists.',
        error_unknown_subcategory: 'Sub-category "{name}" no longer exists.',
        error_duplicate_category: 'A category named "{name}" already exists.',
        error_duplicate_subcategory: 'A sub-category named "{name}" already exists in this category.',
        error_category_in_use: 'Category "{name}" is in use and cannot be deleted (transactions: {transactions}, recurring: {recurring}, sub-categories: {subCategories}, budgets: {budgets}).',
        error_subcategory_in_use: 'Sub-category "{name}" is in use and cannot be deleted (transactions: {transactions}, recurring: {recurring}, budgets: {budgets}).',
        confirm_delete_category: 'Delete the category "{name}"?\n(This cannot be undone, and no transaction or sub-category may use it. Its {merchantRules} merchant rule(s) go with it.)',
        confirm_delete_subcategory: 'Delete the sub-category "{name}"?\n(This cannot be undone, and no transaction may use it. Its {merchantRules} merchant rule(s) go with it.)'
    },
    pt: {
        page_title: "Árvore de Categorias",
        page_subtitle: "Gerencie as categorias e subcategorias utilizadas nos seus lançamentos",
        panel_title: "Estrutura de Diretório",
        btn_new_category: "Nova Categoria",
        label_category_name: "Nome da Categoria",
        placeholder_category_name: "Ex: Alimentação, Lazer",
        label_entry_type: "Tipo de Lançamento",
        kind_expense: "Despesa",
        kind_income: "Receita",
        kind_both: "Ambos",
        btn_save: "Salvar",
        btn_cancel: "Cancelar",
        column_income: "Receitas",
        column_expense: "Despesas",
        empty_income: "Nenhuma categoria de receita.",
        empty_expense: "Nenhuma categoria de despesa.",
        no_subcategories: "Sem subcategorias",
        title_toggle: "Recolher / expandir",
        title_add_subcategory: "Adicionar subcategoria",
        title_delete_category: "Excluir categoria",
        title_delete_subcategory: "Excluir subcategoria",
        placeholder_subcategory: "Nova subcategoria...",
        toast_load_error: "Não foi possível carregar as categorias.",
        toast_subcategory_name_required: "Digite o nome da subcategoria.",
        toast_category_created: 'Categoria "{name}" criada com sucesso!',
        toast_subcategory_created: 'Subcategoria "{name}" adicionada!',
        toast_category_deleted: 'Categoria "{name}" excluída!',
        toast_subcategory_deleted: 'Subcategoria "{name}" excluída!',
        error_create_category_fallback: "O servidor não criou a categoria.",
        error_create_subcategory_fallback: "O servidor não criou a subcategoria.",
        error_delete_category_fallback: "O servidor não excluiu a categoria.",
        error_delete_subcategory_fallback: "O servidor não excluiu a subcategoria.",
        error_default_read_only: "As categorias padrão não podem ser excluídas; crie a sua própria.",
        error_ambiguous_subcategory: 'Várias subcategorias correspondem a "{name}" ({candidates}); o servidor não sabe qual excluir.',
        error_unknown_category: 'A categoria "{name}" não existe mais.',
        error_unknown_subcategory: 'A subcategoria "{name}" não existe mais.',
        error_duplicate_category: 'Já existe uma categoria chamada "{name}".',
        error_duplicate_subcategory: 'Já existe uma subcategoria chamada "{name}" nesta categoria.',
        error_category_in_use: 'A categoria "{name}" está em uso e não pode ser excluída (lançamentos: {transactions}, recorrências: {recurring}, subcategorias: {subCategories}, orçamentos: {budgets}).',
        error_subcategory_in_use: 'A subcategoria "{name}" está em uso e não pode ser excluída (lançamentos: {transactions}, recorrências: {recurring}, orçamentos: {budgets}).',
        confirm_delete_category: 'Deseja realmente excluir a categoria "{name}"?\n(Esta operação é irreversível e requer que nenhum lançamento ou subcategoria esteja vinculado a ela. Suas {merchantRules} regra(s) de estabelecimento vão junto.)',
        confirm_delete_subcategory: 'Deseja realmente excluir a subcategoria "{name}"?\n(Esta operação é irreversível e requer que nenhum lançamento esteja vinculado a ela. Suas {merchantRules} regra(s) de estabelecimento vão junto.)'
    },
    es: {
        page_title: "Árbol de Categorías",
        page_subtitle: "Gestiona las categorías y subcategorías usadas en tus movimientos",
        panel_title: "Estructura de Directorio",
        btn_new_category: "Nueva Categoría",
        label_category_name: "Nombre de la Categoría",
        placeholder_category_name: "Ej: Alimentación, Ocio",
        label_entry_type: "Tipo de Movimiento",
        kind_expense: "Gasto",
        kind_income: "Ingreso",
        kind_both: "Ambos",
        btn_save: "Guardar",
        btn_cancel: "Cancelar",
        column_income: "Ingresos",
        column_expense: "Gastos",
        empty_income: "Ninguna categoría de ingresos.",
        empty_expense: "Ninguna categoría de gastos.",
        no_subcategories: "Sin subcategorías",
        title_toggle: "Contraer / expandir",
        title_add_subcategory: "Añadir subcategoría",
        title_delete_category: "Eliminar categoría",
        title_delete_subcategory: "Eliminar subcategoría",
        placeholder_subcategory: "Nueva subcategoría...",
        toast_load_error: "No se pudieron cargar las categorías.",
        toast_subcategory_name_required: "Escribe el nombre de la subcategoría.",
        toast_category_created: '¡Categoría "{name}" creada con éxito!',
        toast_subcategory_created: '¡Subcategoría "{name}" añadida!',
        toast_category_deleted: '¡Categoría "{name}" eliminada!',
        toast_subcategory_deleted: '¡Subcategoría "{name}" eliminada!',
        error_create_category_fallback: "El servidor no creó la categoría.",
        error_create_subcategory_fallback: "El servidor no creó la subcategoría.",
        error_delete_category_fallback: "El servidor no eliminó la categoría.",
        error_delete_subcategory_fallback: "El servidor no eliminó la subcategoría.",
        error_default_read_only: "Las categorías predeterminadas no se pueden eliminar; crea la tuya.",
        error_ambiguous_subcategory: 'Varias subcategorías coinciden con "{name}" ({candidates}); el servidor no sabe cuál eliminar.',
        error_unknown_category: 'La categoría "{name}" ya no existe.',
        error_unknown_subcategory: 'La subcategoría "{name}" ya no existe.',
        error_duplicate_category: 'Ya existe una categoría llamada "{name}".',
        error_duplicate_subcategory: 'Ya existe una subcategoría llamada "{name}" en esta categoría.',
        error_category_in_use: 'La categoría "{name}" está en uso y no se puede eliminar (movimientos: {transactions}, recurrencias: {recurring}, subcategorías: {subCategories}, presupuestos: {budgets}).',
        error_subcategory_in_use: 'La subcategoría "{name}" está en uso y no se puede eliminar (movimientos: {transactions}, recurrencias: {recurring}, presupuestos: {budgets}).',
        confirm_delete_category: '¿Realmente deseas eliminar la categoría "{name}"?\n(Esta operación es irreversible y requiere que ningún movimiento ni subcategoría esté vinculado a ella. Sus {merchantRules} regla(s) de comercio se eliminan con ella.)',
        confirm_delete_subcategory: '¿Realmente deseas eliminar la subcategoría "{name}"?\n(Esta operación es irreversible y requiere que ningún movimiento esté vinculado a ella. Sus {merchantRules} regla(s) de comercio se eliminan con ella.)'
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);
const { escapeHtml } = window.PATTY;

const Api = {
    categories: '/api/categories',
    subCategories: '/api/sub-categories',
    category: (name) => `/api/categories/${encodeURIComponent(name)}`,
    subCategory: (name) => `/api/sub-categories/${encodeURIComponent(name)}`,
};
const ENTITY_TAGS = ['category'];
const KIND = { expense: 'expense', income: 'income', both: 'both' };
const CODE = window.PATTY.errorCode;
const METHOD = { post: 'POST', delete: 'DELETE' };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const TOAST_SUCCESS = 'success';
const TOAST_ERROR = 'error';
const CLASS = { hidden: 'hidden', collapsed: 'collapsed', active: 'active' };
const FIELD = { categoryName: 'cat-name', categoryKind: 'cat-kind' };
const ID = {
    loading: 'list-loading',
    incomeList: 'income-tree-list',
    expenseList: 'expense-tree-list',
    categoryFormContainer: 'add-category-form-container',
    categoryForm: 'category-form',
    panel: 'categories-panel',
};
const SELECTOR = {
    node: '.tree-node-parent',
    nest: '.subcategories-nest',
    collapse: '.btn-collapse',
    form: '.inline-subcat-form',
    input: '.inline-subcat-form input',
};
const kindButtonId = (kind) => `btn-kind-${kind}`;
const classIf = (condition, name) => (condition ? ` ${name}` : '');
const NOTHING = () => {};
const KEY_ENTER = 'Enter';
const KEY_ESCAPE = 'Escape';

// The toast escapes what it shows, so the names go in as they are.
function namesOf(candidates) {
    return Array.isArray(candidates) ? candidates.filter((name) => typeof name === 'string').join(', ') : '';
}

const noValues = () => ({});
const nameValues = (error) => ({ name: error.name });
const lookupValues = (error) => ({ name: error.query, candidates: namesOf(error.candidates) });
function inUseValues(error) {
    const references = error.references && typeof error.references === 'object' ? error.references : {};
    return {
        name: error.name,
        transactions: window.PATTY.formatNumber(references.transactions),
        recurring: window.PATTY.formatNumber(references.recurring),
        subCategories: window.PATTY.formatNumber(references.subCategories),
        budgets: window.PATTY.formatNumber(references.budgets),
    };
}

// Each write: its success words, its generic words, and per refusal code the key of its words and the values it fills.
const WRITES = {
    createCategory: {
        success: 'toast_category_created',
        fallback: 'error_create_category_fallback',
        refusals: { [CODE.duplicateName]: ['error_duplicate_category', nameValues] },
    },
    createSubCategory: {
        success: 'toast_subcategory_created',
        fallback: 'error_create_subcategory_fallback',
        refusals: { [CODE.duplicateName]: ['error_duplicate_subcategory', nameValues] },
    },
    deleteCategory: {
        success: 'toast_category_deleted',
        fallback: 'error_delete_category_fallback',
        refusals: {
            [CODE.inUse]: ['error_category_in_use', inUseValues],
            [CODE.validation]: ['error_default_read_only', noValues],
            [CODE.unknownCategory]: ['error_unknown_category', lookupValues],
        },
    },
    deleteSubCategory: {
        success: 'toast_subcategory_deleted',
        fallback: 'error_delete_subcategory_fallback',
        refusals: {
            [CODE.inUse]: ['error_subcategory_in_use', inUseValues],
            [CODE.validation]: ['error_default_read_only', noValues],
            [CODE.ambiguousSubCategory]: ['error_ambiguous_subcategory', lookupValues],
            [CODE.unknownSubCategory]: ['error_unknown_subcategory', lookupValues],
        },
    },
};

let categories = [];
let subcategories = [];
let latestLoad = 0;
const collapsedCategories = new Map();

const listLoading = document.getElementById(ID.loading);
const incomeTreeList = document.getElementById(ID.incomeList);
const expenseTreeList = document.getElementById(ID.expenseList);

function httpError(status) {
    return new Error(`HTTP ${status}`);
}

function setBusy(busy) {
    listLoading.classList.toggle(CLASS.active, busy);
}

function byName(a, b) {
    return a.name.localeCompare(b.name, window.PATTY.locale);
}

async function loadData() {
    const isActiveFragment = window.PATTY.current();
    const load = ++latestLoad;
    const isLatest = () => isActiveFragment() && load === latestLoad;
    setBusy(true);
    try {
        const [catsRes, subcatsRes] = await Promise.all([fetch(Api.categories), fetch(Api.subCategories)]);
        if (!catsRes.ok) throw httpError(catsRes.status);
        if (!subcatsRes.ok) throw httpError(subcatsRes.status);
        const [rawCategories, rawSubcategories] = await Promise.all([catsRes.json(), subcatsRes.json()]);
        if (!isLatest()) return;

        categories = rawCategories;
        subcategories = [...rawSubcategories].sort(byName);
        renderTreeView();
    } catch (err) {
        console.error('Error loading categories', err);
        if (isLatest()) window.PATTY.toast(text.t('toast_load_error'), TOAST_ERROR);
    } finally {
        if (isLatest()) setBusy(false);
    }
}

function setCategoryKind(kind) {
    document.getElementById(FIELD.categoryKind).value = kind;
    Object.values(KIND).forEach((option) => {
        document.getElementById(kindButtonId(option)).classList.toggle(CLASS.active, option === kind);
    });
}

function toggleAddCategoryForm() {
    const container = document.getElementById(ID.categoryFormContainer);
    container.classList.toggle(CLASS.hidden);
    if (!container.classList.contains(CLASS.hidden)) {
        document.getElementById(ID.categoryForm).reset();
        setCategoryKind(KIND.expense);
        document.getElementById(FIELD.categoryName).focus();
    }
}

function subcategoriesOf(categoryId) {
    return subcategories.filter((sub) => sub.parentId === categoryId);
}

// A category with sub-categories opens expanded, one without opens collapsed, until the user flips it.
function isCollapsed(categoryId) {
    return collapsedCategories.has(categoryId)
        ? collapsedCategories.get(categoryId)
        : subcategoriesOf(categoryId).length === 0;
}

// A category of kind both is drawn in both columns, so every control finds its parts from the node it sits in.
function nodeOf(trigger) {
    return trigger.closest(SELECTOR.node);
}

function toggleCategoryNode(trigger) {
    const node = nodeOf(trigger);
    const collapsed = !node.classList.contains(CLASS.collapsed);
    collapsedCategories.set(node.dataset.id, collapsed);
    node.classList.toggle(CLASS.collapsed, collapsed);
    node.querySelector(SELECTOR.nest).classList.toggle(CLASS.hidden, collapsed);
    node.querySelector(SELECTOR.collapse).classList.toggle(CLASS.collapsed, collapsed);
}

function toggleAddSubcatForm(trigger, forceShow = false) {
    const node = nodeOf(trigger);
    if (node.classList.contains(CLASS.collapsed)) toggleCategoryNode(node);

    const form = node.querySelector(SELECTOR.form);
    const input = node.querySelector(SELECTOR.input);
    if (forceShow) {
        form.classList.remove(CLASS.hidden);
        input.focus();
        return;
    }
    form.classList.toggle(CLASS.hidden);
    if (form.classList.contains(CLASS.hidden)) input.value = '';
    else input.focus();
}

function renderTreeView() {
    renderColumn(incomeTreeList, KIND.income, 'empty_income');
    renderColumn(expenseTreeList, KIND.expense, 'empty_expense');
}

function renderColumn(list, kind, emptyKey) {
    const inColumn = categories.filter((c) => c.kind === kind || c.kind === KIND.both);
    list.innerHTML = inColumn.length === 0
        ? `<div class="tree-empty">${escapeHtml(text.t(emptyKey))}</div>`
        : inColumn.map(categoryNodeHtml).join('');
}

function subcategoryRowHtml(sub) {
    const title = escapeHtml(text.t('title_delete_subcategory'));
    return `
        <div class="tree-node-child">
            <span>${escapeHtml(sub.name)}</span>
            <button type="button" class="btn-node-action delete-node" title="${title}" aria-label="${title}" data-name="${escapeHtml(sub.name)}" data-action="delete-subcategory">
                <i class="fa-regular fa-trash-can"></i>
            </button>
        </div>`;
}

const isDefaultCategory = (c) => c.names !== null;

function categoryActionsHtml(c) {
    const addTitle = escapeHtml(text.t('title_add_subcategory'));
    const deleteTitle = escapeHtml(text.t('title_delete_category'));
    const deleteButton = isDefaultCategory(c) ? '' : `
            <button type="button" class="btn-node-action delete-node" title="${deleteTitle}" aria-label="${deleteTitle}" data-name="${escapeHtml(c.name)}" data-action="delete-category">
                <i class="fa-regular fa-trash-can"></i>
            </button>`;
    return `
        <div class="category-actions">
            <button type="button" class="btn-node-action add-sub" title="${addTitle}" aria-label="${addTitle}" data-action="add-subcategory">
                <i class="fa-solid fa-plus"></i>
            </button>${deleteButton}
        </div>`;
}

function subcategoryFormHtml() {
    return `
        <div class="inline-subcat-form ${CLASS.hidden}">
            <input type="text" placeholder="${escapeHtml(text.t('placeholder_subcategory'))}" data-action="name-subcategory">
            <button type="button" class="btn-inline-action save" data-action="save-subcategory">${escapeHtml(text.t('btn_save'))}</button>
            <button type="button" class="btn-inline-action cancel" data-action="cancel-subcategory">${escapeHtml(text.t('btn_cancel'))}</button>
        </div>`;
}

function categoryNodeHtml(c) {
    const children = subcategoriesOf(c.id);
    const collapsed = isCollapsed(c.id);
    const id = escapeHtml(c.id);
    const toggleTitle = escapeHtml(text.t('title_toggle'));
    const subsHtml = children.length === 0
        ? `<div class="empty-nest">${escapeHtml(text.t('no_subcategories'))}</div>`
        : children.map(subcategoryRowHtml).join('');
    const badge = c.kind === KIND.both
        ? `<span class="category-badge">${escapeHtml(text.t('kind_both'))}</span>`
        : '';
    return `
        <div class="tree-node-parent${classIf(collapsed, CLASS.collapsed)}" data-id="${id}">
            <div class="category-row-item">
                <div class="category-info">
                    <button type="button" class="btn-collapse${classIf(collapsed, CLASS.collapsed)}" data-action="toggle-node" title="${toggleTitle}" aria-label="${toggleTitle}">
                        <i class="fa-solid fa-chevron-down"></i>
                    </button>
                    <span class="category-name">${escapeHtml(c.name)}</span>
                    ${badge}
                </div>
                ${categoryActionsHtml(c)}
            </div>
            <div class="subcategories-nest${classIf(collapsed, CLASS.hidden)}">
                ${subcategoryFormHtml()}
                ${subsHtml}
            </div>
        </div>`;
}

function handleSubcatKeyDown(e, input) {
    if (e.key === KEY_ENTER) saveSubcategory(input);
    else if (e.key === KEY_ESCAPE) toggleAddSubcatForm(input);
}

function refusalMessage(res, write) {
    const words = Object.fromEntries(
        Object.entries(write.refusals).map(([code, [key, values]]) => [code, (error) => text.fill(key, values(error))]),
    );
    return window.PATTY.refusal(res, { words, fallback: text.t(write.fallback) });
}

const requestOf = ({ url, method, body, approve }) => {
    if (approve) return window.PATTY.deleteAfterPreview(url, { method, body }, approve);
    return fetch(url, body === undefined ? { method } : { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
};

async function sendWrite({ write, url, method, body, approve }) {
    try {
        const res = await requestOf({ url, method, body, approve });
        if (res === null) return { done: false, declined: true };
        return res.ok ? { done: true } : { done: false, message: await refusalMessage(res, write) };
    } catch (err) {
        console.error('Write failed', err);
        return { done: false, message: text.t(write.fallback) };
    }
}

async function runWrite({ write, url, method, body, approve, name, afterSuccess = NOTHING }) {
    const isActiveFragment = window.PATTY.current();
    setBusy(true);
    try {
        const outcome = await sendWrite({ write, url, method, body, approve });
        if (outcome.declined) return;
        if (!outcome.done) return window.PATTY.toast(outcome.message, TOAST_ERROR);
        window.PATTY.toast(text.fill(write.success, { name }), TOAST_SUCCESS);
        if (!isActiveFragment()) return;
        afterSuccess();
        await loadData();
    } finally {
        if (isActiveFragment()) setBusy(false);
    }
}

async function handleCreateCategory(e) {
    e.preventDefault();
    const nameInput = document.getElementById(FIELD.categoryName);
    const name = nameInput.value.trim();
    if (!name) return;

    await runWrite({
        write: WRITES.createCategory,
        url: Api.categories,
        method: METHOD.post,
        body: { name, kind: document.getElementById(FIELD.categoryKind).value },
        name,
        afterSuccess: () => {
            nameInput.value = '';
            toggleAddCategoryForm();
        },
    });
}

async function saveSubcategory(trigger) {
    const node = nodeOf(trigger);
    const input = node.querySelector(SELECTOR.input);
    const name = input.value.trim();
    if (!name) return window.PATTY.toast(text.t('toast_subcategory_name_required'), TOAST_ERROR);

    await runWrite({
        write: WRITES.createSubCategory,
        url: Api.subCategories,
        method: METHOD.post,
        body: { parentId: node.dataset.id, name },
        name,
        afterSuccess: () => {
            input.value = '';
            toggleAddSubcatForm(node);
        },
    });
}

async function deleteNode({ confirmKey, write, url, name }) {
    const approve = (wouldDelete) =>
        window.confirm(text.fill(confirmKey, { name: wouldDelete.name, merchantRules: wouldDelete.merchantRules }));
    await runWrite({ write, url, method: METHOD.delete, approve, name });
}

function handleDeleteCategory(name) {
    return deleteNode({ confirmKey: 'confirm_delete_category', write: WRITES.deleteCategory, url: Api.category(name), name });
}

function handleDeleteSubcategory(name) {
    return deleteNode({
        confirmKey: 'confirm_delete_subcategory',
        write: WRITES.deleteSubCategory,
        url: Api.subCategory(name),
        name,
    });
}

function handleAppDataChanged(entities) {
    if (entities.some((tag) => ENTITY_TAGS.includes(tag))) loadData();
}

text.translate();
window.PATTY.delegate(document.getElementById(ID.panel), ACTIONS);
loadData();
});
