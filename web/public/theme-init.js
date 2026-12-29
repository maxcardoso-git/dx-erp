// Aplica o tema antes da primeira pintura, para a tela não piscar. Mesma regra de src/app/theme.ts.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem('supply:tema');
  } catch {
    // Sem armazenamento, vale o tema claro.
  }
  var dark =
    saved === 'escuro' ||
    (saved === 'sistema' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
