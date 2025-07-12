const dom = {
    loader: document.getElementById('loader'),
    errorMessage: document.getElementById('error-message'),
    projectForm: document.getElementById('project-form'),
    projectInput: document.getElementById('project-input'),
    myProjectsBtn: document.getElementById('my-projects-btn'),
    myProjectsContainer: document.getElementById('my-projects-container'),
    myProjectsList: document.getElementById('my-projects-list'),
    myProjectsControls: document.getElementById('my-projects-controls'),
    myProjectsSearch: document.getElementById('my-projects-search'),
    myProjectsFilters: document.getElementById('my-projects-filters'),
    myProjectsLoader: document.getElementById('my-projects-loader'),
    inspectorContent: document.getElementById('inspector-content'),
    projectTitle: document.getElementById('project-title'),
    projectOwner: document.getElementById('project-owner'),
    projectOwnerLink: document.getElementById('project-owner-link'),
    versionList: document.getElementById('version-list'),
    fileList: document.getElementById('file-list'),
    fileVersionLabel: document.getElementById('file-version-label'),
    projectIframe: document.getElementById('project-iframe'),
    iframePlaceholder: document.getElementById('iframe-placeholder'),
    chatContainer: document.getElementById('chat-container'),
    chatMessages: document.getElementById('chat-messages'),
    chatForm: document.getElementById('chat-form'),
    chatInput: document.getElementById('chat-input'),
    chatSubmitBtn: document.querySelector('#chat-form button'),
    chatContextIndicator: document.getElementById('chat-context-indicator'),
    contextLabel: document.getElementById('context-label'),
};

let state = {
    currentUser: null,
    currentProject: null,
    currentRevision: null,
    currentFile: null,
    revisions: [],
    files: [],
    conversationHistory: [],
    isChatting: false,
    myProjects: {
        projects: [],
        cursor: null,
        hasNextPage: false,
        isLoading: false,
        query: '',
        range: 'all',
    }
};

function showLoader(isLoading) {
    dom.loader.classList.toggle('hidden', !isLoading);
}

function showError(message) {
    dom.errorMessage.textContent = message;
    dom.errorMessage.classList.remove('hidden');
    setTimeout(() => dom.errorMessage.classList.add('hidden'), 5000);
}

function resetUI() {
    dom.inspectorContent.classList.add('hidden');
    dom.myProjectsContainer.classList.add('hidden');
    dom.versionList.innerHTML = '';
    dom.fileList.innerHTML = '';
    dom.projectIframe.src = 'about:blank';
    dom.iframePlaceholder.style.display = 'flex';
    dom.chatInput.disabled = true;
    dom.chatSubmitBtn.disabled = true;
    dom.chatContextIndicator.classList.add('hidden');
    state = {
        ...state,
        currentProject: null,
        currentRevision: null,
        currentFile: null,
        revisions: [],
        files: [],
        conversationHistory: [],
        myProjects: { // Reset myProjects state as well
            projects: [],
            cursor: null,
            hasNextPage: false,
            isLoading: false,
            query: state.myProjects.query, // keep search settings
            range: state.myProjects.range,
        }
    };
    addSystemMessageToChat("Load a project to get started.");
}

async function parseProjectInput(input) {
    input = input.trim();
    try {
        const url = new URL(input);
        const pathParts = url.pathname.split('/').filter(p => p);

        if (pathParts[0] === '@' && pathParts.length >= 2) {
            const username = pathParts[0].substring(1);
            const slug = pathParts[1];
            return { user: username, slug };
        }
        if (pathParts[0] === 'p' && pathParts[1]) {
            return { id: pathParts[1] };
        }
    } catch (e) {
        // Not a full URL, try other formats
        if (input.includes('/')) {
            const [user, slug] = input.split('/');
            return { user, slug };
        }
        // Assume it's an ID
        return { id: input };
    }
    return null;
}

async function loadProject(params) {
    resetUI();
    showLoader(true);
    try {
        let projectData;
        if (params.id) {
            projectData = await websim.api.projects.getProject({ id: params.id });
        } else if (params.user && params.slug) {
            projectData = await websim.api.projects.getProjectBySlug({ user: params.user, slug: params.slug });
        } else {
            throw new Error("Invalid project identifier.");
        }

        if (!projectData || !projectData.project) {
            throw new Error("Project not found.");
        }

        state.currentProject = projectData.project;
        await displayProjectDetails();
        await fetchAndDisplayVersions();

    } catch (error) {
        console.error("Failed to load project:", error);
        showError(error.message || "Could not load the project.");
        resetUI();
    } finally {
        showLoader(false);
    }
}

function displayProjectDetails() {
    dom.inspectorContent.classList.remove('hidden');
    const { title, created_by } = state.currentProject;
    dom.projectTitle.textContent = title || 'Untitled Project';
    dom.projectOwner.textContent = `@${created_by.username}`;
    dom.projectOwnerLink.href = `https://websim.com/@${created_by.username}`;
}

async function fetchAndDisplayVersions() {
    const { id } = state.currentProject;
    const revisionsData = await websim.api.projects.getProjectRevisions({ id });
    state.revisions = revisionsData.revisions.data.sort((a,b) => b.project_revision.version - a.project_revision.version);
    
    dom.versionList.innerHTML = '';
    state.revisions.forEach(({ project_revision }) => {
        const li = document.createElement('li');
        li.dataset.versionId = project_revision.id;
        li.dataset.versionNumber = project_revision.version;
        li.textContent = `Version ${project_revision.version} ${project_revision.draft ? '(Draft)' : ''}`;
        li.addEventListener('click', () => handleVersionSelect(project_revision));
        dom.versionList.appendChild(li);
    });
}

async function handleVersionSelect(revision) {
    state.currentRevision = revision;
    state.currentFile = null;

    // Update UI selection
    document.querySelectorAll('#version-list li').forEach(li => {
        li.classList.toggle('selected', li.dataset.versionId === revision.id);
    });

    // Update Iframe
    if (revision.site_id) {
        dom.projectIframe.src = `https://websim.com/c/${revision.site_id}`;
        dom.iframePlaceholder.style.display = 'none';
    } else {
        dom.projectIframe.src = 'about:blank';
        dom.iframePlaceholder.style.display = 'flex';
        dom.iframePlaceholder.textContent = "This version doesn't have a viewable site.";
    }

    // Fetch and display files
    await fetchAndDisplayFiles(revision.version);

    // Update chat
    const site = state.revisions.find(r => r.project_revision.id === revision.id).site;
    const promptText = site?.prompt?.text || "N/A";
    const chatContext = `Version ${revision.version}`;
    updateChatContext(chatContext, `Prompt: "${promptText}"`);
}

async function fetchAndDisplayFiles(version) {
    dom.fileList.innerHTML = '<li>Loading files...</li>';
    dom.fileVersionLabel.textContent = `(v${version})`;

    const { id } = state.currentProject;
    try {
        const assetsData = await websim.api.projects.getAssets({ id, version });
        state.files = assetsData.assets;
        dom.fileList.innerHTML = '';

        if (state.files.length === 0) {
            dom.fileList.innerHTML = '<li>No files in this version.</li>';
            return;
        }

        state.files.forEach(file => {
            const li = document.createElement('li');
            li.dataset.filePath = file.path;
            li.textContent = file.path;
            li.addEventListener('click', () => handleFileSelect(file));
            dom.fileList.appendChild(li);
        });
    } catch (error) {
        console.error("Failed to load files:", error);
        dom.fileList.innerHTML = '<li>Error loading files.</li>';
    }
}

function handleFileSelect(file) {
    state.currentFile = file;
    document.querySelectorAll('#file-list li').forEach(li => {
        li.classList.toggle('selected', li.dataset.filePath === file.path);
    });
    const chatContext = `File: ${file.path} (v${state.currentRevision.version})`;
    updateChatContext(chatContext, `Selected file '${file.path}'`);
}

function updateChatContext(label, systemMessage) {
    state.conversationHistory = [];
    dom.chatInput.disabled = false;
    dom.chatSubmitBtn.disabled = false;
    dom.contextLabel.textContent = label;
    dom.chatContextIndicator.classList.remove('hidden');
    addSystemMessageToChat(systemMessage);
}

function addMessageToChat(text, type) {
    const messageWrapper = document.createElement('div');
    messageWrapper.classList.add('message', type);
    
    // Naive markdown for code blocks
    text = text.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
    messageWrapper.innerHTML = text;
    
    // Insert at the top since container is flex-direction: column-reverse
    dom.chatMessages.insertBefore(messageWrapper, dom.chatMessages.firstChild);
}

function addSystemMessageToChat(text) {
    addMessageToChat(text, 'system');
}

async function handleChatSubmit(e) {
    e.preventDefault();
    const userInput = dom.chatInput.value.trim();
    if (!userInput || state.isChatting) return;

    addMessageToChat(userInput, 'user');
    state.conversationHistory.push({ role: 'user', content: userInput });
    dom.chatInput.value = '';
    dom.chatInput.disabled = true;
    dom.chatSubmitBtn.disabled = true;
    state.isChatting = true;

    try {
        const systemPrompt = await buildSystemPrompt();
        
        const completion = await websim.chat.completions.create({
            messages: [
                { role: 'system', content: systemPrompt },
                ...state.conversationHistory.slice(-10) // keep history short
            ]
        });

        const aiResponse = completion.content;
        addMessageToChat(aiResponse, 'ai');
        state.conversationHistory.push(completion);

    } catch (error) {
        console.error('Chat error:', error);
        addMessageToChat('Sorry, I encountered an error.', 'error');
    } finally {
        state.isChatting = false;
        dom.chatInput.disabled = false;
        dom.chatSubmitBtn.disabled = false;
        dom.chatInput.focus();
    }
}

async function buildSystemPrompt() {
    let prompt = `You are a helpful and expert web developer assistant. You are analyzing a Websim project.
    Project: "${state.currentProject.title}" by @${state.currentProject.created_by.username}.`;

    if (state.currentRevision) {
        const site = state.revisions.find(r => r.project_revision.id === state.currentRevision.id).site;
        const versionPrompt = site?.prompt?.text || "Not available";
        prompt += `\nYou are focused on Version ${state.currentRevision.version}. The user's prompt for this version was: "${versionPrompt}".`;
    }

    if (state.currentFile) {
        prompt += `\nThe user has selected the file "${state.currentFile.path}".`;
        try {
            const contentRes = await websim.api.projects.getAssetContent({
                id: state.currentProject.id,
                version: state.currentRevision.version,
                path: state.currentFile.path
            });
            prompt += ` Here is its content:\n\`\`\`\n${contentRes.content}\n\`\`\``;
        } catch (e) {
            prompt += `\nCould not fetch the file content. Inform the user about this issue.`;
        }
    }
    
    prompt += "\nProvide concise, helpful, and accurate information based on this context. When showing code, use markdown code blocks.";
    return prompt;
}

function showMyProjectsLoader(isLoading) {
    state.myProjects.isLoading = isLoading;
    dom.myProjectsLoader.classList.toggle('hidden', !isLoading);
}

async function fetchMyProjects(loadMore = false) {
    if (state.myProjects.isLoading) return;
    if (loadMore && !state.myProjects.hasNextPage) return;

    showMyProjectsLoader(true);

    if (!loadMore) {
        dom.myProjectsList.innerHTML = '';
        state.myProjects.cursor = null;
        state.myProjects.projects = [];
    }

    try {
        let projectsData;
        const { query, range, cursor } = state.myProjects;

        if (query) {
             // Use search feed for queries with range support
            const searchResults = await websim.api.feed.getSearchFeed({
                search: query,
                sort: 'newest',
                range: range,
                for_user_id: state.currentUser.id,
                limit: 20,
                offset: state.myProjects.projects.length
            });
            
            const projects = searchResults.feed.data.map(item => ({ project: item.project, cursor: null }));
            projectsData = { 
                projects: {
                    data: projects,
                    meta: { 
                        // Simulate pagination meta for search
                        has_next_page: searchResults.feed.data.length === 20,
                        end_cursor: 'offset-based' // Placeholder
                    }
                }
            };
        } else {
             // Use standard user projects endpoint for browsing
            projectsData = await websim.api.users.getUserProjects({
                user: state.currentUser.username,
                first: 20,
                after: cursor,
                sort_by: 'updated_at',
            });
        }
        
        const { data, meta } = projectsData.projects;

        state.myProjects.projects.push(...data);
        state.myProjects.hasNextPage = meta.has_next_page;
        state.myProjects.cursor = meta.end_cursor;

        if (data.length > 0) {
            data.forEach(({ project }) => {
                if (!project) return;
                const li = document.createElement('li');
                li.textContent = project.title || 'Untitled Project';
                li.dataset.projectId = project.id;
                li.addEventListener('click', () => {
                    dom.myProjectsContainer.classList.add('hidden');
                    loadProject({ id: project.id });
                });
                dom.myProjectsList.appendChild(li);
            });
        } else if (!loadMore) {
            dom.myProjectsList.innerHTML = '<li>No projects found.</li>';
        }

    } catch (error) {
        console.error("Failed to fetch my projects:", error);
        showError("Could not fetch projects.");
    } finally {
        showMyProjectsLoader(false);
    }
}

async function handleLoadMyProjects() {
    if (!state.currentUser) {
        showError("You need to be logged in to see your projects.");
        return;
    }
    
    resetUI();
    dom.inspectorContent.classList.add('hidden');
    dom.myProjectsContainer.classList.remove('hidden');
    
    // Initial fetch
    await fetchMyProjects();
}

async function init() {
    try {
        state.currentUser = await websim.auth.getUser();
    } catch (e) {
        console.info("User not logged in.");
        dom.myProjectsBtn.disabled = true;
        dom.myProjectsBtn.title = "Log in to use this feature";
    }

    dom.projectForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = dom.projectInput.value;
        if (!input) return;
        const params = await parseProjectInput(input);
        if (params) {
            loadProject(params);
        } else {
            showError("Invalid input. Please use a Websim URL, project ID, or user/slug format.");
        }
    });

    dom.myProjectsBtn.addEventListener('click', handleLoadMyProjects);
    dom.chatForm.addEventListener('submit', handleChatSubmit);

    dom.myProjectsList.addEventListener('scroll', () => {
        const { scrollTop, scrollHeight, clientHeight } = dom.myProjectsList;
        if (scrollTop + clientHeight >= scrollHeight - 5) { // 5px buffer
            fetchMyProjects(true);
        }
    });

    let searchTimeout;
    dom.myProjectsSearch.addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            state.myProjects.query = dom.myProjectsSearch.value.trim();
            fetchMyProjects();
        }, 300);
    });

    dom.myProjectsFilters.addEventListener('click', (e) => {
        if (e.target.classList.contains('filter-btn')) {
            dom.myProjectsFilters.querySelector('.active').classList.remove('active');
            e.target.classList.add('active');
            state.myProjects.range = e.target.dataset.range;
            if (state.myProjects.query) {
                fetchMyProjects();
            }
        }
    });
}

init();