/* Runs before first paint: applies the saved or system colour theme and marks JS as available. */
(function () {
  var root = document.documentElement, theme = null;
  try { theme = localStorage.getItem('theme'); } catch (e) {}
  if (theme !== 'dark' && theme !== 'light') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  root.setAttribute('data-theme', theme);
  root.classList.remove('no-js');
  root.classList.add('js');
})();
