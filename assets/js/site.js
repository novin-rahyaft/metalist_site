/* Metalist Expert — shared behaviour for every page.
   Everything here is progressive enhancement: the site works without it. */
(function () {
  'use strict';

  /* ---------- Mobile navigation ---------- */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('primary-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      nav.classList.toggle('is-open', !open);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) {
        toggle.setAttribute('aria-expanded', 'false');
        nav.classList.remove('is-open');
        toggle.focus();
      }
    });
    nav.addEventListener('click', function (e) {
      var link = e.target.closest('a');
      if (link && nav.classList.contains('is-open') && link.getAttribute('href').indexOf('#') !== -1) {
        toggle.setAttribute('aria-expanded', 'false');
        nav.classList.remove('is-open');
      }
    });
  }

  /* ---------- Dropdown menus (click / keyboard; hover handled in CSS) ---------- */
  var menuButtons = document.querySelectorAll('.has-menu > .nav-link[aria-expanded]');
  function closeMenus(except) {
    menuButtons.forEach(function (btn) {
      if (btn === except) return;
      btn.setAttribute('aria-expanded', 'false');
      btn.parentElement.classList.remove('is-open');
    });
  }
  menuButtons.forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = btn.getAttribute('aria-expanded') === 'true';
      closeMenus(btn);
      btn.setAttribute('aria-expanded', String(!open));
      btn.parentElement.classList.toggle('is-open', !open);
    });
  });
  document.addEventListener('click', function () { closeMenus(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenus(); });

  /* ---------- Header shadow once the page scrolls ---------- */
  var header = document.querySelector('.site-header');
  if (header) {
    var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ---------- Image lightbox for galleries ---------- */
  var zoomLinks = document.querySelectorAll('a.zoom');
  if (zoomLinks.length && typeof HTMLDialogElement === 'function') {
    var dialog = document.createElement('dialog');
    dialog.className = 'lightbox';
    dialog.setAttribute('aria-label', 'Enlarged image');
    dialog.innerHTML = '<button class="lightbox-close" type="button" aria-label="Close">&times;</button><img alt=""><p></p>';
    document.body.appendChild(dialog);
    var dImg = dialog.querySelector('img');
    var dCap = dialog.querySelector('p');
    dialog.querySelector('.lightbox-close').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    zoomLinks.forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        var img = link.querySelector('img');
        var fig = link.closest('figure');
        var cap = fig && fig.querySelector('figcaption strong');
        dImg.src = link.getAttribute('href');
        dImg.alt = img ? img.alt : '';
        dCap.textContent = cap ? cap.textContent : '';
        dialog.showModal();
      });
    });
  }

  /* ---------- Contact form (Cloudflare Turnstile + /api/contact) ---------- */
  var form = document.getElementById('contactForm');
  if (form) {
    var status = document.getElementById('form-status');
    var button = form.querySelector('button[type="submit"]');
    var setStatus = function (msg, kind) {
      status.textContent = msg;
      status.className = 'form-status' + (kind ? ' is-' + kind : '');
    };

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      setStatus('');

      var data = new FormData(form);
      var name = String(data.get('name') || '').trim();
      var email = String(data.get('email') || '').trim();
      var company = String(data.get('company') || '').trim();
      var message = String(data.get('message') || '').trim();
      var tokenField = form.querySelector('[name="cf-turnstile-response"]');
      var token = tokenField ? tokenField.value : '';

      if (name.length < 2) { setStatus('Enter your full name.', 'error'); form.name.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setStatus('Enter a valid email address, for example name@company.com.', 'error'); form.email.focus(); return; }
      if (message.length < 10) { setStatus('Add a few more details to your message (at least 10 characters).', 'error'); form.message.focus(); return; }
      if (!token) { setStatus('Complete the security check above the Send button, then send again.', 'error'); return; }

      var label = button.textContent;
      button.disabled = true;
      button.textContent = 'Sending…';

      try {
        var res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name, email: email, company: company, message: message, 'cf-turnstile-response': token })
        });
        if (res.ok) {
          form.reset();
          setStatus('Message sent. We will reply to ' + email + ' as soon as possible.', 'success');
        } else {
          setStatus('Your message was not sent. Please try again, or email info@metalistexpert.com.', 'error');
        }
      } catch (err) {
        setStatus('Your message was not sent because the connection failed. Check your connection and try again, or email info@metalistexpert.com.', 'error');
      } finally {
        button.disabled = false;
        button.textContent = label;
        if (window.turnstile && typeof window.turnstile.reset === 'function') window.turnstile.reset();
      }
    });
  }
})();
