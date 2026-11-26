/** platform-page.js - Starts plataforma.html (a script file because the page's CSP refuses inline scripts) */
document.addEventListener('DOMContentLoaded', () => {
    UI.init();
    Platform.mount(document.getElementById('platform'));
});
