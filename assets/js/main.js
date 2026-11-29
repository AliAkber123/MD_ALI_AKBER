(function () {
  'use strict';
  var doc = document, root = doc.documentElement;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Colour theme toggle (initial theme is set by theme-init.js)
  var themeBtn = doc.getElementById('theme-toggle');
  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (!themeBtn) return;
    themeBtn.setAttribute('aria-pressed', String(theme === 'dark'));
    themeBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  }
  applyTheme(root.getAttribute('data-theme') || 'light');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('theme', next); } catch (e) {}
    });
  }

  // Show/hide toggles: mobile menu and sidebar links
  function toggle(buttonId, listId) {
    var btn = doc.getElementById(buttonId), list = doc.getElementById(listId);
    if (!btn || !list) return null;
    function set(open) { btn.setAttribute('aria-expanded', String(open)); list.classList.toggle('is-open', open); }
    btn.addEventListener('click', function () { set(btn.getAttribute('aria-expanded') !== 'true'); });
    return { close: function () { set(false); }, btn: btn, list: list };
  }
  var menu = toggle('nav-toggle', 'nav-list');
  toggle('follow-toggle', 'follow-list');
  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && menu && menu.list.classList.contains('is-open')) { menu.close(); menu.btn.focus(); }
  });
  if (menu) {
    menu.list.addEventListener('click', function (e) { if (e.target.closest('a')) menu.close(); });
  }

  var contactMenu = doc.getElementById('contact-menu');
  if (contactMenu) {
    var contactToggle = contactMenu.querySelector('summary');
    var contactPanel = contactMenu.querySelector('.contact-menu__panel');
    var copyButton = contactMenu.querySelector('button');
    var emailAddress = contactMenu.querySelector('input');
    var copyStatus = contactMenu.querySelector('[role="status"]');
    var masthead = doc.querySelector('.masthead');
    copyButton.hidden = false;
    emailAddress.hidden = true;

    function placeContactPanel() {
      contactMenu.classList.remove('contact-menu--below');
      var visibleTop = masthead ? masthead.getBoundingClientRect().bottom : 0;
      if (contactPanel.getBoundingClientRect().top < visibleTop) contactMenu.classList.add('contact-menu--below');
    }

    function closeContactMenu() {
      contactMenu.open = false;
      contactToggle.focus();
    }

    doc.addEventListener('click', function (e) {
      if (contactMenu.open && !contactMenu.contains(e.target)) contactMenu.open = false;
    });
    contactMenu.addEventListener('keydown', function (e) {
      if (contactMenu.open && e.key === 'Escape') closeContactMenu();
    });
    contactMenu.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', closeContactMenu);
    });
    contactMenu.addEventListener('toggle', function () {
      if (contactMenu.open) {
        placeContactPanel();
        return;
      }
      copyStatus.textContent = '';
      emailAddress.hidden = true;
    });

    copyButton.addEventListener('click', async function () {
      copyStatus.textContent = '';
      try {
        await navigator.clipboard.writeText(emailAddress.value);
        if (contactMenu.open) {
          emailAddress.hidden = true;
          copyStatus.textContent = 'Email address copied.';
          placeContactPanel();
        }
      } catch (error) {
        if (!contactMenu.open) return;
        copyStatus.textContent = 'Copy the selected email address.';
        emailAddress.hidden = false;
        placeContactPanel();
        emailAddress.focus();
        emailAddress.select();
      }
    });
  }

  // Project cards with two images: cross-fade slowly, pause on hover/focus, skip for reduced motion
  if (!reduceMotion) {
    doc.querySelectorAll('[data-rotator]').forEach(function (box) {
      var imgs = box.querySelectorAll('img'), i = 0, paused = false;
      if (imgs.length < 2) return;
      box.classList.add('is-rotating');
      imgs[0].classList.add('is-on');
      var card = box.closest('.project') || box;
      card.addEventListener('mouseenter', function () { paused = true; });
      card.addEventListener('mouseleave', function () { paused = false; });
      card.addEventListener('focusin', function () { paused = true; });
      card.addEventListener('focusout', function () { paused = false; });
      setInterval(function () {
        if (paused || doc.hidden) return;
        imgs[i].classList.remove('is-on');
        i = (i + 1) % imgs.length;
        imgs[i].classList.add('is-on');
      }, 4000);
    });
  }
})();
