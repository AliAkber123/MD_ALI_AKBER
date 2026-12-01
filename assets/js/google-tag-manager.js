(function () {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());

  var containerScript = document.createElement('script');
  containerScript.async = true;
  containerScript.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-NVBCQD9Q';
  document.head.appendChild(containerScript);
})();
