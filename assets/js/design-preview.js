// Archived appearance remains reachable by an explicit link. Ordinary visits,
// invitations and automatic update URLs all open the current edition.
(function () {
    if (new URLSearchParams(location.search).get('design') === 'classic') {
        delete document.documentElement.dataset.rkDesign;
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#05070f');
    }
})();
