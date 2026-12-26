window.PATTY.definePage('dashboards', function () {
const CODE_MODAL_ID = 'modal-view-code';
const ACTIONS = {
    click: {
        'pick-file': () => document.getElementById('dash-file').click(),
        'close-code': () => closeModal(CODE_MODAL_ID),
        'view-code': (button) => viewDashboardHtml(button.dataset.name),
        'download': (button) => downloadDashboard(button.dataset.name),
        'delete-dashboard': (button) => deleteDashboard(button.dataset.name),
    },
    change: { 'read-file': (_input, event) => handleFileChange(event) },
    submit: { 'upload': (_form, event) => handleUploadDashboard(event) },
};
const TRANSLATIONS = {
    en: {
        page_title: "Dashboard Management",
        page_subtitle: "Monitor, view or upload new dashboard layouts to the PATTY platform",
        panel_active_title: "Active Dashboards",
        panel_upload_title: "Register/Update Dashboard",
        label_dash_name: "Dashboard Name",
        placeholder_dash_name: "E.g. overview, projections, comparative",
        hint_dash_name: "Use lowercase letters without spaces or accents.",
        label_layout_file: "Layout File (.html)",
        upload_prompt: "Click to choose the HTML file",
        upload_size_hint: "Recommended maximum size: 500KB",
        no_file_selected: "No file selected",
        btn_upload: "Upload Dashboard",
        btn_close: "Close",
        btn_view_code: "View Code",
        btn_download: "Download",
        btn_delete: "Delete",
        empty_dashboards: "No active dashboards.",
        updated_at: "Updated at: {date}",
        date_unknown: "Unknown",
        modal_code_title: "Source Code: {name}.html",
        confirm_delete_dashboard: 'Are you sure you want to delete dashboard "{name}"?',
        toast_list_error: "Error fetching the dashboard list.",
        toast_list_network_error: "Connection error fetching dashboards.",
        toast_file_required: "Please select a valid HTML file.",
        toast_upload_success: 'Dashboard "{name}" updated successfully!',
        toast_upload_error: "Error registering the dashboard on the server.",
        toast_conflict: "The dashboards changed at the same time. Try again.",
        error_upload_built_in: "This is a built-in page saved without its script, so it would not work. Ask your assistant for a new dashboard built from the dashboard guide.",
        error_default_read_only: "Default dashboards can't be deleted; save your own under another name.",
        error_unknown_dashboard: 'The dashboard "{name}" no longer exists.',
        toast_upload_network_error: "Connection error uploading the dashboard.",
        toast_code_error: "Could not load the dashboard source code.",
        toast_code_network_error: "Connection error reading the code.",
        toast_delete_success: 'Dashboard "{name}" deleted successfully!',
        toast_delete_error: "Error deleting the dashboard.",
        toast_delete_network_error: "Network error deleting the dashboard.",
        toast_download_started: 'Download of "{name}.html" started!',
        toast_download_error: "Error downloading the dashboard layout.",
        toast_download_network_error: "Network error downloading."
    },
    pt: {
        page_title: "Gerenciamento de Dashboards",
        page_subtitle: "Monitore, visualize ou envie novos layouts de dashboards para a plataforma PATTY",
        panel_active_title: "Dashboards Ativos",
        panel_upload_title: "Registrar/Atualizar Dashboard",
        label_dash_name: "Nome do Dashboard",
        placeholder_dash_name: "Ex: overview, projecoes, comparativo",
        hint_dash_name: "Use letras minúsculas sem espaços ou acentos.",
        label_layout_file: "Arquivo do Layout (.html)",
        upload_prompt: "Clique para escolher o arquivo HTML",
        upload_size_hint: "Tamanho máximo recomendado: 500KB",
        no_file_selected: "Nenhum arquivo selecionado",
        btn_upload: "Enviar Dashboard",
        btn_close: "Fechar",
        btn_view_code: "Ver Código",
        btn_download: "Baixar",
        btn_delete: "Excluir",
        empty_dashboards: "Nenhum dashboard ativo.",
        updated_at: "Atualizado em: {date}",
        date_unknown: "Desconhecida",
        modal_code_title: "Código Fonte: {name}.html",
        confirm_delete_dashboard: 'Deseja realmente excluir o dashboard "{name}"?',
        toast_list_error: "Erro ao buscar a lista de dashboards.",
        toast_list_network_error: "Erro de conexão ao buscar dashboards.",
        toast_file_required: "Por favor, selecione um arquivo HTML válido.",
        toast_upload_success: 'Dashboard "{name}" atualizado com sucesso!',
        toast_upload_error: "Erro ao registrar o dashboard no servidor.",
        toast_conflict: "Os dashboards foram alterados ao mesmo tempo. Tente novamente.",
        error_upload_built_in: "Esta é uma página nativa salva sem o seu script, então não funcionaria. Peça ao seu assistente um novo dashboard feito a partir do guia de dashboards.",
        error_default_read_only: "Os dashboards padrão não podem ser excluídos; salve o seu com outro nome.",
        error_unknown_dashboard: 'O dashboard "{name}" não existe mais.',
        toast_upload_network_error: "Erro de conexão ao enviar o dashboard.",
        toast_code_error: "Não foi possível carregar o código fonte do dashboard.",
        toast_code_network_error: "Erro de conexão ao ler código.",
        toast_delete_success: 'Dashboard "{name}" excluído com sucesso!',
        toast_delete_error: "Erro ao excluir o dashboard.",
        toast_delete_network_error: "Erro de rede ao excluir o dashboard.",
        toast_download_started: 'Download de "{name}.html" iniciado!',
        toast_download_error: "Erro ao baixar o layout do dashboard.",
        toast_download_network_error: "Erro de rede ao baixar."
    },
    es: {
        page_title: "Gestión de Dashboards",
        page_subtitle: "Supervise, visualice o suba nuevos diseños de dashboards a la plataforma PATTY",
        panel_active_title: "Dashboards Activos",
        panel_upload_title: "Registrar/Actualizar Dashboard",
        label_dash_name: "Nombre del Dashboard",
        placeholder_dash_name: "Ej: overview, proyecciones, comparativo",
        hint_dash_name: "Use letras minúsculas sin espacios ni acentos.",
        label_layout_file: "Archivo del Diseño (.html)",
        upload_prompt: "Haga clic para elegir el archivo HTML",
        upload_size_hint: "Tamaño máximo recomendado: 500KB",
        no_file_selected: "Ningún archivo seleccionado",
        btn_upload: "Subir Dashboard",
        btn_close: "Cerrar",
        btn_view_code: "Ver Código",
        btn_download: "Descargar",
        btn_delete: "Eliminar",
        empty_dashboards: "No hay dashboards activos.",
        updated_at: "Actualizado el: {date}",
        date_unknown: "Desconocida",
        modal_code_title: "Código Fuente: {name}.html",
        confirm_delete_dashboard: '¿Realmente desea eliminar el dashboard "{name}"?',
        toast_list_error: "Error al obtener la lista de dashboards.",
        toast_list_network_error: "Error de conexión al obtener los dashboards.",
        toast_file_required: "Seleccione un archivo HTML válido.",
        toast_upload_success: '¡Dashboard "{name}" actualizado con éxito!',
        toast_upload_error: "Error al registrar el dashboard en el servidor.",
        toast_conflict: "Los dashboards cambiaron al mismo tiempo. Inténtalo de nuevo.",
        error_upload_built_in: "Esta es una página incorporada guardada sin su script, así que no funcionaría. Pide a tu asistente un dashboard nuevo creado a partir de la guía de dashboards.",
        error_default_read_only: "Los dashboards predeterminados no se pueden eliminar; guarda el tuyo con otro nombre.",
        error_unknown_dashboard: 'El dashboard "{name}" ya no existe.',
        toast_upload_network_error: "Error de conexión al subir el dashboard.",
        toast_code_error: "No se pudo cargar el código fuente del dashboard.",
        toast_code_network_error: "Error de conexión al leer el código.",
        toast_delete_success: '¡Dashboard "{name}" eliminado con éxito!',
        toast_delete_error: "Error al eliminar el dashboard.",
        toast_delete_network_error: "Error de red al eliminar el dashboard.",
        toast_download_started: '¡Descarga de "{name}.html" iniciada!',
        toast_download_error: "Error al descargar el diseño del dashboard.",
        toast_download_network_error: "Error de red al descargar."
    }
};

const text = window.PATTY.i18n(TRANSLATIONS);


        var CODE = window.PATTY.errorCode;
        var unknownDashboardWords = {
            [CODE.unknownDashboard]: (error) => text.fill('error_unknown_dashboard', { name: error.query })
        };
        // The attribute only the built-in pages carry: the server names it when it refuses a copy of one.
        var BUILT_IN_PAGE_ATTRIBUTE = 'data-patty-page';
        var isBuiltInPageIssue = (issue) => String(issue).includes(BUILT_IN_PAGE_ATTRIBUTE);
        // Only as the sole reason: with others beside it, the server's list shows them all at once.
        var builtInPageWords = ({ issues }) =>
            issues?.length === 1 && isBuiltInPageIssue(issues[0]) ? text.t('error_upload_built_in') : undefined;
        // A validation refusal of a delete can only be a default; one of an upload carries the server's reasons.
        var REFUSALS = {
            upload: {
                words: { [CODE.conflict]: () => text.t('toast_conflict'), [CODE.validation]: builtInPageWords },
                fallback: 'toast_upload_error'
            },
            remove: {
                words: {
                    [CODE.conflict]: () => text.t('toast_conflict'),
                    [CODE.validation]: () => text.t('error_default_read_only')
                },
                fallback: 'toast_delete_error'
            },
            code: { words: unknownDashboardWords, fallback: 'toast_code_error' },
            download: { words: unknownDashboardWords, fallback: 'toast_download_error' }
        };

        // State
        var dashboards = [];
        var uploadedHtmlContent = "";

        // Elements
        var listLoading = document.getElementById('list-loading');
        var formLoading = document.getElementById('form-loading');
        var dashboardList = document.getElementById('dashboard-list');
        var uploadFilename = document.getElementById('upload-filename');

        // Open/Close Modal Helper
        function openModal(id) {
            document.getElementById(id).classList.add('open');
        }

        function closeModal(id) {
            document.getElementById(id).classList.remove('open');
        }

        // Close modal on ESC key
        window.PATTY.listenWhileOnScreen('keydown', (e) => {
            if (e.key === 'Escape') {
                const activeModal = document.querySelector('.modal-overlay.open');
                if (activeModal) {
                    closeModal(activeModal.id);
                }
            }
        });

        // Load dashboards from API
        async function loadDashboards() {
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await fetch('/api/dashboards');
                if (!isActiveFragment()) return;
                if (res.ok) {
                    const loaded = await res.json();
                    if (!isActiveFragment()) return;
                    dashboards = loaded;
                    // Sort by name
                    dashboards.sort((a, b) => a.name.localeCompare(b.name));
                    renderDashboardList();
                } else {
                    window.PATTY.toast(text.t('toast_list_error'), "error");
                }
            } catch (err) {
                console.error("Error fetching dashboards:", err);
                if (!isActiveFragment()) return;
                window.PATTY.toast(text.t('toast_list_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        // Render Dashboard item cards
        function renderDashboardList() {
            dashboardList.innerHTML = '';

            if (dashboards.length === 0) {
                dashboardList.innerHTML = `<div style="text-align:center; padding:3rem 0; color:var(--text-dark); font-style:italic;">${window.PATTY.escapeHtml(text.t('empty_dashboards'))}</div>`;
                return;
            }

            dashboards.forEach(d => {
                const card = document.createElement('div');
                card.className = 'dashboard-item-card';

                const updateDate = d.updatedAt ? window.PATTY.formatDateTime(d.updatedAt) : text.t('date_unknown');

                card.innerHTML = `
                    <div class="dashboard-info">
                        <span class="dashboard-name">${window.PATTY.escapeHtml(d.name)}</span>
                        <div class="dashboard-meta">
                            <i class="fa-regular fa-clock"></i>
                            <span>${window.PATTY.escapeHtml(text.fill('updated_at', { date: updateDate }))}</span>
                        </div>
                    </div>
                    <div class="dashboard-actions">
                        <button type="button" class="btn-action" data-action="view-code" data-name="${window.PATTY.escapeHtml(d.name)}">
                            <i class="fa-solid fa-code"></i> ${window.PATTY.escapeHtml(text.t('btn_view_code'))}
                        </button>
                        <button type="button" class="btn-action" data-action="download" data-name="${window.PATTY.escapeHtml(d.name)}">
                            <i class="fa-solid fa-circle-down"></i> ${window.PATTY.escapeHtml(text.t('btn_download'))}
                        </button>
                        <button type="button" class="btn-action danger" data-action="delete-dashboard" data-name="${window.PATTY.escapeHtml(d.name)}">
                            <i class="fa-solid fa-trash-can"></i> ${window.PATTY.escapeHtml(text.t('btn_delete'))}
                        </button>
                    </div>
                `;

                dashboardList.appendChild(card);
            });
        }

        // Handle File Select
        function handleFileChange(e) {
            const file = e.target.files[0];
            if (!file) return;

            // Automatically pre-fill name from filename (without extension)
            const nameField = document.getElementById('dash-name');
            const nameWithoutExt = file.name.replace(/\.html$/i, '').toLowerCase();
            nameField.value = nameWithoutExt;

            uploadFilename.textContent = file.name;
            uploadFilename.style.display = 'block';

            // Read HTML content
            const reader = new FileReader();
            reader.onload = function(evt) {
                uploadedHtmlContent = evt.target.result;
            };
            reader.readAsText(file);
        }

        const refusalMessage = (res, call) => window.PATTY.refusal(res, { words: call.words, fallback: text.t(call.fallback) });

        // Handle Dashboard Upload
        async function handleUploadDashboard(e) {
            e.preventDefault();
            const nameField = document.getElementById('dash-name');
            const name = nameField.value.trim().toLowerCase();

            if (!name) return;
            if (!uploadedHtmlContent) {
                window.PATTY.toast(text.t('toast_file_required'), "error");
                return;
            }

            const isActiveFragment = window.PATTY.current();
            formLoading.classList.add('active');
            try {
                const res = await fetch('/api/dashboards', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, html: uploadedHtmlContent })
                });

                if (res.ok) {
                    window.PATTY.toast(text.fill('toast_upload_success', { name }));
                    if (!isActiveFragment()) return;
                    // Reset fields
                    nameField.value = '';
                    uploadFilename.textContent = text.t('no_file_selected');
                    uploadFilename.style.display = 'none';
                    document.getElementById('dash-file').value = '';
                    uploadedHtmlContent = '';
                    await loadDashboards();
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.upload), "error");
                }
            } catch (err) {
                console.error("Error uploading dashboard:", err);
                window.PATTY.toast(text.t('toast_upload_network_error'), "error");
            } finally {
                if (isActiveFragment()) formLoading.classList.remove('active');
            }
        }

        // View Dashboard HTML source code inside modal
        async function viewDashboardHtml(name) {
            // GET /ui/:name always serves the shell (same HTML for every dashboard, the client
            // resolves :name itself) — the dashboard's own fragment lives in GET /api/dashboards/:name's
            // `html` field instead.
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await fetch(`/api/dashboards/${encodeURIComponent(name)}`);
                if (!isActiveFragment()) return;
                if (res.ok) {
                    const { html } = await res.json();
                    if (!isActiveFragment()) return;
                    document.getElementById('modal-code-title').innerHTML = `<i class="fa-solid fa-code"></i> ${window.PATTY.escapeHtml(text.fill('modal_code_title', { name }))}`;
                    document.getElementById('modal-code-viewer').textContent = html;
                    openModal(CODE_MODAL_ID);
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.code), "error");
                }
            } catch (err) {
                console.error("Error reading dashboard code:", err);
                if (!isActiveFragment()) return;
                window.PATTY.toast(text.t('toast_code_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        async function deleteDashboard(name) {
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await window.PATTY.deleteAfterPreview(
                    `/api/dashboards/${encodeURIComponent(name)}`,
                    { method: 'DELETE' },
                    (wouldDelete) => confirm(text.fill('confirm_delete_dashboard', { name: wouldDelete.dashboard }))
                );
                if (res === null) return;
                if (res.ok) {
                    window.PATTY.toast(text.fill('toast_delete_success', { name }));
                    if (isActiveFragment()) await loadDashboards();
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.remove), "error");
                }
            } catch (err) {
                console.error("Error deleting dashboard:", err);
                window.PATTY.toast(text.t('toast_delete_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        // Trigger dynamic file download in browser
        async function downloadDashboard(name) {
            // Same reasoning as viewDashboardHtml: GET /ui/:name serves the shell, not this
            // dashboard's own fragment — read GET /api/dashboards/:name's `html` field instead.
            const isActiveFragment = window.PATTY.current();
            listLoading.classList.add('active');
            try {
                const res = await fetch(`/api/dashboards/${encodeURIComponent(name)}`);
                if (res.ok) {
                    const { html } = await res.json();
                    const blob = new Blob([html], { type: 'text/html' });
                    const link = document.createElement('a');
                    link.href = URL.createObjectURL(blob);
                    link.download = `${name}.html`;
                    link.click();
                    URL.revokeObjectURL(link.href);
                    window.PATTY.toast(text.fill('toast_download_started', { name }));
                } else {
                    window.PATTY.toast(await refusalMessage(res, REFUSALS.download), "error");
                }
            } catch (err) {
                console.error("Error downloading file:", err);
                window.PATTY.toast(text.t('toast_download_network_error'), "error");
            } finally {
                if (isActiveFragment()) listLoading.classList.remove('active');
            }
        }

        // Bootstrap load
        text.translate();
        window.PATTY.delegate(document.getElementById('dashboard-panels'), ACTIONS);
        window.PATTY.delegate(document.getElementById(CODE_MODAL_ID), ACTIONS);
        loadDashboards();

// ADR-027 Live-update listener
window.onAppDataChanged = function(entities) {
    var affected = entities.some(function(tag) {
        return ['dashboard'].indexOf(tag) !== -1;
    });
    if (affected) {
        console.log("dashboards refetching due to entity change:", entities);
        loadDashboards();
    }
};
});
