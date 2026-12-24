window.PATTY.definePage('tags', function () {
window.tagsPage = {
    toggleAddTagForm: toggleAddTagForm,
    handleCreateTag: handleCreateTag,
    handleDeleteTag: handleDeleteTag,
};
// State variables
        var tagsList = [];
        var CODE = window.PATTY.errorCode;
        var REFUSALS = {
            create: {
                words: {
                    [CODE.duplicateName]: () => text.t('toast_create_duplicate'),
                    [CODE.conflict]: () => text.t('toast_conflict')
                },
                fallback: 'toast_create_error'
            },
            remove: {
                words: { [CODE.conflict]: () => text.t('toast_conflict') },
                fallback: 'toast_delete_error'
            }
        };

        // Elements
        var listLoading = document.getElementById('list-loading');
        var tagsListContainer = document.getElementById('tags-list');

        // Fetch all tags from API
        async function loadTagsData() {
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await fetch('/api/tags');
                if (!isActiveFragment()) return;
                if (res.ok) {
                    const loaded = await res.json();
                    if (!isActiveFragment()) return;
                    tagsList = loaded;
                    tagsList.sort((a, b) => a.name.localeCompare(b.name, window.PATTY.locale));
                } else {
                    window.PATTY.toast(text.t('toast_load_error'), "error");
                }
                renderTagsList();
            } catch (err) {
                console.error("Error loading tags:", err);
                if (!isActiveFragment()) return;
                window.PATTY.toast(text.t('toast_load_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        // Render tags grid
        function renderTagsList() {
            tagsListContainer.innerHTML = '';
            
            if (tagsList.length === 0) {
                tagsListContainer.innerHTML = `
                    <div class="empty-tags-message">${window.PATTY.escapeHtml(text.t('empty_tags_message'))}</div>
                `;
                return;
            }

            tagsList.forEach(tag => {
                const card = document.createElement('div');
                card.className = 'tag-pill-card';
                card.id = `tag-${tag.id}`;
                card.innerHTML = `
                    <div class="tag-pill-info">
                        <i class="fa-solid fa-tag"></i>
                        <span class="tag-pill-name" title="${window.PATTY.escapeHtml(tag.name)}">${window.PATTY.escapeHtml(tag.name)}</span>
                    </div>
                    <button type="button" class="btn-tag-delete" title="${window.PATTY.escapeHtml(text.t('btn_delete_tag'))}" aria-label="${window.PATTY.escapeHtml(text.t('btn_delete_tag'))}" onclick="tagsPage.handleDeleteTag('${escapeJsAttr(tag.id)}', '${escapeJsAttr(tag.name)}')">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                `;
                tagsListContainer.appendChild(card);
            });
        }

        // Toggle New Tag Form visibility
        function toggleAddTagForm() {
            const container = document.getElementById('add-tag-form-container');
            container.classList.toggle('hidden');
            if (!container.classList.contains('hidden')) {
                document.getElementById('tag-form').reset();
                document.getElementById('tag-name').focus();
            }
        }

        const refusalMessage = (res, write) => window.PATTY.refusal(res, { words: write.words, fallback: text.t(write.fallback) });

        // Handle Form Submission (Create tag)
        async function handleCreateTag(event) {
            event.preventDefault();
            const inputName = document.getElementById('tag-name');
            const name = inputName.value.trim();

            if (!name) {
                window.PATTY.toast(text.t('toast_name_required'), "error");
                return;
            }

            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await fetch('/api/tags', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name })
                });

                if (res.ok) {
                    window.PATTY.toast(text.fill('toast_success_tag_created', { name }));
                    if (!isActiveFragment()) return;
                    toggleAddTagForm();
                    await loadTagsData();
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.create), "error");
                }
            } catch (err) {
                console.error("Error creating tag:", err);
                window.PATTY.toast(text.t('toast_create_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        async function handleDeleteTag(id, name) {
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await window.PATTY.deleteAfterPreview(
                    `/api/tags/${encodeURIComponent(id)}`,
                    { method: 'DELETE' },
                    (wouldDelete) => confirm(text.fill('confirm_delete_tag', { name: wouldDelete.tag, transactions: wouldDelete.transactions }))
                );
                if (res === null) return;

                if (res.ok) {
                    window.PATTY.toast(text.fill('toast_success_tag_deleted', { name }));
                    if (isActiveFragment()) await loadTagsData();
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.remove), "error");
                }
            } catch (err) {
                console.error("Error deleting tag:", err);
                window.PATTY.toast(text.t('toast_delete_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        // Escapes a value for safe embedding as a single-quoted JS string literal *inside* an
        // HTML attribute (e.g. onclick="fn('${escapeJsAttr(value)}')"). escapeHtml() alone is not
        // enough here: the browser HTML-decodes the attribute before the JS parser reads it, so an
        // HTML-escaped quote round-trips back into a real quote and still breaks out of the string.
        // Escaping backslash+quote for the JS layer first, then HTML-escaping the result for the
        // attribute layer, survives that decode step correctly for both layers.
        function escapeJsAttr(str) {
            if (!str) return '';
            return window.PATTY.escapeHtml(String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
        }

const TRANSLATIONS = {
    en: {
        tags_title: "Tag Management",
        tags_subtitle: "Manage tags to label and organize your transactions",
        panel_title_tags: "Active Tags",
        btn_new_tag: "New Tag",
        label_tag_name: "Tag Name",
        placeholder_tag_name: "E.g. work, travel, refund",
        empty_tags_message: "No tags registered.",
        btn_save: "Save",
        btn_cancel: "Cancel",
        btn_delete_tag: "Delete tag",
        toast_success_tag_created: 'Tag "{name}" created successfully!',
        toast_success_tag_deleted: 'Tag "{name}" deleted successfully!',
        toast_load_error: "Error loading the tag list.",
        toast_load_network_error: "Network error loading tags.",
        toast_name_required: "Enter the tag name.",
        toast_create_error: "Error creating the tag.",
        toast_create_duplicate: "This tag already exists.",
        toast_conflict: "The tags changed at the same time. Try again.",
        toast_create_network_error: "Network error creating the tag.",
        toast_delete_error: "Error deleting the tag.",
        toast_delete_network_error: "Network error deleting the tag.",
        confirm_delete_tag: 'Delete the tag "{name}"?\n(It is removed from the {transactions} transaction(s) it is on.)'
    },
    pt: {
        tags_title: "Gerenciar Tags",
        tags_subtitle: "Gerencie as tags utilizadas para rotular e categorizar suas transações",
        panel_title_tags: "Tags Ativas",
        btn_new_tag: "Nova Tag",
        label_tag_name: "Nome da Tag",
        placeholder_tag_name: "Ex: trabalho, viagem, reembolso",
        empty_tags_message: "Nenhuma tag cadastrada.",
        btn_save: "Salvar",
        btn_cancel: "Cancelar",
        btn_delete_tag: "Excluir tag",
        toast_success_tag_created: 'Tag "{name}" criada com sucesso!',
        toast_success_tag_deleted: 'Tag "{name}" excluída com sucesso!',
        toast_load_error: "Erro ao carregar lista de tags.",
        toast_load_network_error: "Erro de rede ao carregar tags.",
        toast_name_required: "Digite o nome da tag.",
        toast_create_error: "Erro ao criar tag.",
        toast_create_duplicate: "Esta tag já existe.",
        toast_conflict: "As tags foram alteradas ao mesmo tempo. Tente novamente.",
        toast_create_network_error: "Erro de rede ao criar tag.",
        toast_delete_error: "Erro ao excluir tag.",
        toast_delete_network_error: "Erro de rede ao excluir tag.",
        confirm_delete_tag: 'Excluir a tag "{name}"?\n(Ela sai das {transactions} transação(ões) em que está.)'
    },
    es: {
        tags_title: "Administrar Etiquetas",
        tags_subtitle: "Administre las etiquetas utilizadas para etiquetar y organizar sus transacciones",
        panel_title_tags: "Etiquetas Activas",
        btn_new_tag: "Nueva Etiqueta",
        label_tag_name: "Nombre de la Etiqueta",
        placeholder_tag_name: "Ej: trabajo, viaje, reembolso",
        empty_tags_message: "No hay etiquetas registradas.",
        btn_save: "Guardar",
        btn_cancel: "Cancelar",
        btn_delete_tag: "Eliminar etiqueta",
        toast_success_tag_created: '¡Etiqueta "{name}" creada con éxito!',
        toast_success_tag_deleted: '¡Etiqueta "{name}" eliminada con éxito!',
        toast_load_error: "Error al cargar la lista de etiquetas.",
        toast_load_network_error: "Error de red al cargar las etiquetas.",
        toast_name_required: "Escriba el nombre de la etiqueta.",
        toast_create_error: "Error al crear la etiqueta.",
        toast_create_duplicate: "Esta etiqueta ya existe.",
        toast_conflict: "Las etiquetas cambiaron al mismo tiempo. Inténtelo de nuevo.",
        toast_create_network_error: "Error de red al crear la etiqueta.",
        toast_delete_error: "Error al eliminar la etiqueta.",
        toast_delete_network_error: "Error de red al eliminar la etiqueta.",
        confirm_delete_tag: '¿Eliminar la etiqueta "{name}"?\n(Se quita de las {transactions} transacción(es) en las que está.)'
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);


text.translate();
loadTagsData();

// ADR-027 Live-update listener
window.onAppDataChanged = function(entities) {
    var affected = entities.some(function(tag) {
        return ['tag'].indexOf(tag) !== -1;
    });
    if (affected) {
        console.log("tags refetching due to entity change:", entities);
        loadTagsData();
    }
};
});
