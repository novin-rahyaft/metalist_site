/* Metalist Expert — blog listing.
   Articles are loaded from the Seotize articles API and shown in a dialog.
   Article HTML comes from a third party, so it is sanitised before display. */
(function () {
  'use strict';

  var API_BASE = 'https://api.seotize.net/articles';
  var SITE_URL = 'metalistexpert.com';
  var PAGE_SIZE = 9;
  var root = document.documentElement.getAttribute('data-root') || '';
  var FALLBACK_IMG = root + 'images/brand/og-image.png';

  var grid = document.getElementById('blog-grid');
  var state = document.getElementById('blog-state');
  var pager = document.getElementById('blog-pagination');
  var dialog = document.getElementById('article-dialog');
  if (!grid || !state || !pager || !dialog) return;

  var dTitle = document.getElementById('article-title');
  var dDate = document.getElementById('article-date');
  var dImages = document.getElementById('article-images');
  var dBody = document.getElementById('article-body');
  var dRelated = document.getElementById('article-related');

  var articles = [];
  var currentPage = 1;
  var totalPages = 1;
  var totalArticles = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) {
    u = String(u || '').trim();
    return /^(https?:)?\/\//i.test(u) || /^[\w./-]+$/.test(u) ? u : FALLBACK_IMG;
  }
  function formatDate(s) {
    var d = new Date(s);
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
  }
  function images(a) {
    return (a && a.images && a.images.length) ? a.images.map(safeUrl) : [FALLBACK_IMG];
  }
  function sanitize(html) {
    var doc = new DOMParser().parseFromString('<div>' + (html || '') + '</div>', 'text/html');
    doc.querySelectorAll('script,style,iframe,object,embed,form,input,button,link,meta,base').forEach(function (n) { n.remove(); });
    doc.querySelectorAll('*').forEach(function (el) {
      Array.prototype.slice.call(el.attributes).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        var val = attr.value.trim().toLowerCase();
        if (name.indexOf('on') === 0 || name === 'style' || name === 'srcdoc') el.removeAttribute(attr.name);
        if ((name === 'href' || name === 'src' || name === 'xlink:href') && (val.indexOf('javascript:') === 0 || val.indexOf('data:text') === 0)) el.removeAttribute(attr.name);
      });
      if (el.tagName === 'A') { el.setAttribute('rel', 'noopener'); }
      if (el.tagName === 'IMG') { el.setAttribute('loading', 'lazy'); }
    });
    return doc.body.firstChild.innerHTML;
  }
  function showState(title, text) {
    state.hidden = false;
    state.innerHTML = (title ? '<h2>' + esc(title) + '</h2>' : '') + '<p>' + esc(text) + '</p>';
  }
  function fallbackImg(img) {
    img.addEventListener('error', function onErr() { img.removeEventListener('error', onErr); img.src = FALLBACK_IMG; });
  }

  async function loadArticles(page) {
    showState('', 'Loading articles…');
    grid.innerHTML = '';
    pager.innerHTML = '';
    try {
      var res = await fetch(API_BASE + '?url=' + encodeURIComponent(SITE_URL + '/') + '&page=' + page + '&page_size=' + PAGE_SIZE);
      var data = await res.json();
      var list = data && data.data && data.data.articles;
      if (!res.ok || !Array.isArray(list)) throw new Error('Unexpected response');
      articles = list;
      var p = data.pagination || data.data.pagination || {};
      currentPage = p.current || page;
      totalPages = p.pages || 1;
      totalArticles = p.total || list.length;
      if (!list.length) {
        showState('No articles yet', 'New articles on materials engineering will appear here. In the meantime, see our project case studies.');
        return;
      }
      state.hidden = true;
      renderCards();
      renderPager();
    } catch (err) {
      showState('Articles could not be loaded', 'Refresh the page to try again, or come back later.');
    }
  }

  function renderCards() {
    grid.innerHTML = articles.map(function (a) {
      return '<li class="blog-card">' +
        '<img src="' + esc(images(a)[0]) + '" alt="" loading="lazy">' +
        '<div class="blog-card-body"><time datetime="' + esc(a.creation_time) + '">' + esc(formatDate(a.creation_time)) + '</time>' +
        '<h2><button class="blog-card-link" type="button" data-id="' + esc(a.article_id) + '">' + esc(a.subject) + '</button></h2></div></li>';
    }).join('');
    grid.querySelectorAll('img').forEach(fallbackImg);
  }

  function renderPager() {
    var html = '';
    if (totalPages > 1) {
      html += '<button type="button" data-page="' + (currentPage - 1) + '"' + (currentPage <= 1 ? ' disabled' : '') + ' aria-label="Previous page">‹</button>';
      for (var i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || Math.abs(i - currentPage) <= 2) {
          html += '<button type="button" data-page="' + i + '"' + (i === currentPage ? ' aria-current="page"' : '') + '>' + i + '</button>';
        } else if (Math.abs(i - currentPage) === 3) {
          html += '<span aria-hidden="true">…</span>';
        }
      }
      html += '<button type="button" data-page="' + (currentPage + 1) + '"' + (currentPage >= totalPages ? ' disabled' : '') + ' aria-label="Next page">›</button>';
    }
    var from = (currentPage - 1) * PAGE_SIZE + 1;
    var to = Math.min(currentPage * PAGE_SIZE, totalArticles);
    html += '<span class="count">Showing ' + from + '–' + to + ' of ' + totalArticles + ' articles</span>';
    pager.innerHTML = html;
  }

  async function openArticle(id, push) {
    dTitle.textContent = 'Loading article…';
    dDate.textContent = '';
    dImages.innerHTML = '';
    dBody.innerHTML = '';
    dRelated.innerHTML = '';
    if (!dialog.open) dialog.showModal();
    try {
      var res = await fetch(API_BASE + '?url=' + encodeURIComponent(SITE_URL + '/') + '&article_id=' + encodeURIComponent(id));
      var data = await res.json();
      var a = data && data.data && data.data.article;
      if (!res.ok || !a) throw new Error('Not found');
      dTitle.textContent = a.subject || '';
      dDate.textContent = formatDate(a.creation_time);
      dDate.setAttribute('datetime', a.creation_time || '');
      dImages.innerHTML = images(a).map(function (src) { return '<img src="' + esc(src) + '" alt="">'; }).join('');
      dImages.querySelectorAll('img').forEach(fallbackImg);
      dBody.innerHTML = sanitize(a.body) || '<p>This article has no text yet.</p>';
      var others = articles.filter(function (o) { return String(o.article_id) !== String(id); }).slice(0, 4);
      dRelated.innerHTML = others.length
        ? '<h2>More articles</h2><ul>' + others.map(function (o) {
            return '<li><button type="button" data-id="' + esc(o.article_id) + '">' + esc(o.subject) + '</button></li>';
          }).join('') + '</ul>'
        : '';
      dialog.scrollTop = 0;
      document.title = (a.subject ? a.subject + ' | ' : '') + 'Metalist Expert blog';
      if (push !== false) {
        var url = new URL(window.location);
        url.searchParams.set('id', id);
        history.pushState({ id: id }, '', url);
      }
    } catch (err) {
      dTitle.textContent = 'This article could not be loaded';
      dBody.innerHTML = '<p>Close this window and select the article again, or come back later.</p>';
    }
  }

  function closeArticle() {
    if (dialog.open) dialog.close();
  }

  grid.addEventListener('click', function (e) {
    var card = e.target.closest('.blog-card');
    var btn = card && card.querySelector('.blog-card-link');
    if (btn) openArticle(btn.getAttribute('data-id'));
  });
  dRelated.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-id]');
    if (b) openArticle(b.getAttribute('data-id'));
  });
  pager.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-page]');
    if (!b || b.disabled) return;
    loadArticles(parseInt(b.getAttribute('data-page'), 10));
    window.scrollTo({ top: 0 });
  });
  document.getElementById('article-close').addEventListener('click', closeArticle);
  dialog.addEventListener('click', function (e) { if (e.target === dialog) closeArticle(); });
  dialog.addEventListener('close', function () {
    document.title = 'Blog | Metalist Expert';
    var url = new URL(window.location);
    if (url.searchParams.has('id')) {
      url.searchParams.delete('id');
      history.pushState({}, '', url);
    }
  });
  window.addEventListener('popstate', function () {
    var id = new URLSearchParams(location.search).get('id');
    if (id) openArticle(id, false); else closeArticle();
  });

  loadArticles(1).then(function () {
    var id = new URLSearchParams(location.search).get('id');
    if (id) openArticle(id, false);
  });
})();
