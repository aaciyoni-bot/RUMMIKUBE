// Keep the selected appearance across the game, account screens and club reports.
(function () {
  const query = new URLSearchParams(location.search).get('design');
  let preview = query === '206';
  try {
    if (query === '206') sessionStorage.setItem('rk-design', '206');
    else if (query === 'classic') sessionStorage.removeItem('rk-design');
    preview = sessionStorage.getItem('rk-design') === '206';
  } catch (_) {}
  if (preview) {
    document.documentElement.dataset.rkDesign = '206';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#123b35');
  }
})();
