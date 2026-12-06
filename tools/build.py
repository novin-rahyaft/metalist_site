#!/usr/bin/env python3
"""Build the Metalist Expert static site.

Pages live in src/pages/ as HTML fragments with a small metadata block.
Shared markup (head, header, footer) lives in src/partials/.
Running this script writes finished HTML files to the repository root,
at the same paths the live site already uses (index.html, services/*.html, ...).

    python3 tools/build.py          # build every page
    python3 tools/build.py --check  # build, then fail if a local link or image is missing

No third-party packages are needed (Python 3.8+).

Metadata block (first thing in each page file):

    <!--meta
    title: Page title shown in the browser tab
    description: One or two sentences for search results
    og_image: images/services/example.webp     (optional, path from site root)
    nav: services                              (which main-menu item to highlight)
    crumbs: Home=index.html; Services=index.html#services; Failure analysis
    head: <script ...></script>                (optional extra tags for <head>)
    robots: noindex                            (optional)
    root: absolute                             (optional; links start with / instead of ../)
    redirect: services/new-page.html           (optional; makes this file forward to another page)
    body_class: has-hero                       (optional; class on <body>)
    -->

In page content, write {{root}} before every site-relative URL, e.g.
<img src="{{root}}images/team/k-dadashzadeh.webp" alt="...">. The build fills in
the right relative path, adds width/height to images and lazy-loads them
(add data-eager to an <img> that is visible without scrolling).
"""
import datetime
import hashlib
import html
import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src', 'pages')
PARTIALS = os.path.join(ROOT, 'src', 'partials')
SITE_URL = 'https://metalistexpert.com'
NAV_KEYS = ['home', 'about', 'services', 'technologies', 'products', 'research', 'projects', 'team', 'blog']


# ---------------------------------------------------------------- images
def image_size(path):
    """Return (width, height) for PNG, JPEG and WebP files, or None."""
    with open(path, 'rb') as f:
        head = f.read(32)
        if head[:8] == b'\x89PNG\r\n\x1a\n':
            return struct.unpack('>II', head[16:24])
        if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
            chunk = head[12:16]
            if chunk == b'VP8 ':
                f.seek(26)
                w, h = struct.unpack('<HH', f.read(4))
                return w & 0x3FFF, h & 0x3FFF
            if chunk == b'VP8L':
                f.seek(21)
                b = f.read(4)
                w = 1 + (((b[1] & 0x3F) << 8) | b[0])
                h = 1 + (((b[3] & 0xF) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6))
                return w, h
            if chunk == b'VP8X':
                f.seek(24)
                b = f.read(6)
                w = 1 + (b[0] | (b[1] << 8) | (b[2] << 16))
                h = 1 + (b[3] | (b[4] << 8) | (b[5] << 16))
                return w, h
        if head[:2] == b'\xff\xd8':
            f.seek(2)
            while True:
                marker = f.read(2)
                if len(marker) < 2 or marker[0] != 0xFF:
                    return None
                if marker[1] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    f.read(3)
                    h, w = struct.unpack('>HH', f.read(4))
                    return w, h
                length = struct.unpack('>H', f.read(2))[0]
                f.seek(length - 2, 1)
    return None


def enhance_images(markup, page_dir):
    def fix(match):
        tag = match.group(0)
        src = re.search(r'\ssrc="([^"]+)"', tag)
        if not src or src.group(1).startswith(('http:', 'https:', 'data:')):
            return tag
        eager = ' data-eager' in tag
        tag = tag.replace(' data-eager', '')
        if ' width=' not in tag:
            url = src.group(1).split('?')[0]
            path = os.path.join(ROOT, url.lstrip('/')) if url.startswith('/') else os.path.normpath(os.path.join(page_dir, url))
            if os.path.exists(path):
                size = image_size(path)
                if size:
                    tag = tag[:-1].rstrip('/').rstrip() + ' width="%d" height="%d">' % size
        if eager:
            if 'fetchpriority' not in tag:
                tag = tag[:-1] + ' fetchpriority="high">'
        else:
            if 'loading=' not in tag:
                tag = tag[:-1] + ' loading="lazy">'
        if 'decoding=' not in tag:
            tag = tag[:-1] + ' decoding="async">'
        return tag
    return re.sub(r'<img\b[^>]*>', fix, markup)


# ---------------------------------------------------------------- pages
def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def parse_page(text):
    m = re.match(r'\s*<!--meta\n(.*?)\n-->\n?', text, re.S)
    if not m:
        raise ValueError('missing <!--meta ... --> block')
    meta = {}
    for line in m.group(1).splitlines():
        if ':' in line:
            key, value = line.split(':', 1)
            meta[key.strip()] = value.strip()
    return meta, text[m.end():]


def breadcrumb(meta, root, url_path):
    crumbs = [c.strip() for c in meta.get('crumbs', '').split(';') if c.strip()]
    if not crumbs:
        return '', None
    items, ld = [], []
    for i, c in enumerate(crumbs, 1):
        if '=' in c:
            label, href = c.split('=', 1)
            items.append('<li><a href="%s%s">%s</a></li>' % (root, href.strip(), html.escape(label.strip())))
            target = '/' if href.strip() == 'index.html' else '/' + href.strip()
        else:
            label, target = c, url_path
            items.append('<li aria-current="page">%s</li>' % html.escape(label))
        ld.append({'@type': 'ListItem', 'position': i, 'name': label.strip(), 'item': SITE_URL + target})
    nav = '<nav class="breadcrumb" aria-label="Breadcrumb"><ol>%s</ol></nav>' % ''.join(items)
    schema = {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': ld}
    return nav, schema


def mark_current(header, rel_path, root):
    """Add aria-current="page" to header links that point at this page."""
    target = root + rel_path

    def fix(m):
        tag = m.group(0)
        href = re.search(r'href="([^"]+)"', tag).group(1)
        if href == target and 'aria-current' not in tag:
            return tag[:-1] + ' aria-current="page">'
        return tag
    return re.sub(r'<a\b[^>]*href="[^"]+"[^>]*>', fix, header)


def asset_versions():
    """Short content hashes so browsers fetch CSS/JS again whenever they change."""
    versions = {}
    for rel in ('assets/css/site.css', 'assets/js/site.js', 'assets/js/blog.js', 'assets/js/engineering.js'):
        with open(os.path.join(ROOT, rel), 'rb') as f:
            versions[rel] = hashlib.sha1(f.read()).hexdigest()[:10]
    return versions


def add_versions(page, root, versions):
    for rel, v in versions.items():
        page = page.replace('"%s%s"' % (root, rel), '"%s%s?v=%s"' % (root, rel, v))
    return version_media(page, root)


_media_hashes = {}


def version_media(page, root):
    """Add ?v=<content hash> to local images and PDFs, so a replaced file is never served from an old cache."""
    pattern = re.compile(r'(?<=["\s,])(%s((?:images|PDF)/[^"\s,?#]+\.(?:webp|png|jpe?g|gif|svg|ico|pdf)))(?=[\s",])' % re.escape(root))

    def fix(m):
        rel = m.group(2)
        if rel not in _media_hashes:
            path = os.path.join(ROOT, rel)
            if not os.path.exists(path):
                return m.group(1)
            with open(path, 'rb') as f:
                _media_hashes[rel] = hashlib.sha1(f.read()).hexdigest()[:8]
        return '%s?v=%s' % (m.group(1), _media_hashes[rel])
    return pattern.sub(fix, page)


REDIRECT_PAGE = '''<!DOCTYPE html>
<html lang="en-GB">
<!-- Generated by tools/build.py from src/pages/%(rel)s. This old address forwards to the new page. -->
<head>
<meta charset="utf-8">
<title>This page has moved | Metalist Expert</title>
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="%(url)s">
<meta http-equiv="refresh" content="0; url=%(target)s">
<script>location.replace(%(target_js)s + location.hash);</script>
</head>
<body>
<p>This page has moved to <a href="%(target)s">%(url)s</a>.</p>
</body>
</html>
'''


def build_page(src_path, partials, year, versions):
    rel = os.path.relpath(src_path, SRC).replace(os.sep, '/')
    depth = rel.count('/')
    meta, body = parse_page(read(src_path))
    # {{include:name}} inserts src/partials/name.html, for blocks shared by several pages
    body = re.sub(r'\{\{include:([\w-]+)\}\}', lambda m: read(os.path.join(PARTIALS, m.group(1) + '.html')).strip(), body)
    if meta.get('redirect'):
        target = '../' * depth + meta['redirect']
        out_path = os.path.join(ROOT, rel)
        with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(REDIRECT_PAGE % {'rel': rel, 'url': SITE_URL + '/' + meta['redirect'],
                                     'target': target, 'target_js': json.dumps(target)})
        return out_path, None
    # 'root: absolute' makes every link start with '/', for pages served at any
    # URL depth (such as the 404 page).
    root = '/' if meta.get('root') == 'absolute' else '../' * depth
    url_path = '/' if rel == 'index.html' else '/' + rel
    canonical = SITE_URL + url_path
    og_image = SITE_URL + '/' + meta.get('og_image', 'images/brand/og-image.png')

    crumb_html, crumb_schema = breadcrumb(meta, root, url_path)
    body = body.replace('{{breadcrumb}}', crumb_html)
    schema_tags = ''
    if crumb_schema:
        schema_tags = '<script type="application/ld+json">%s</script>' % json.dumps(crumb_schema, ensure_ascii=False)

    values = {
        'root': root,
        'year': str(year),
        'title': html.escape(meta['title'], quote=True),
        'description': html.escape(meta['description'], quote=True),
        'canonical': canonical,
        'og_image': og_image,
        'og_type': 'website',
        'extra_head': meta.get('head', '') + schema_tags,
        'robots': meta.get('robots', 'index, follow'),
    }
    for key in NAV_KEYS:
        values['cur_' + key] = ' is-current' if meta.get('nav') == key else ''

    def fill(text):
        return re.sub(r'\{\{(\w+)\}\}', lambda m: values.get(m.group(1), m.group(0)), text)

    header = mark_current(fill(partials['header']), rel, root)
    page = (
        '<!DOCTYPE html>\n<html lang="en-GB">\n'
        '<!-- Generated by tools/build.py from src/pages/%s. Edit that file, then run: python3 tools/build.py -->\n'
        % rel
        + fill(partials['head'])
        + ('<body class="%s">\n' % html.escape(meta['body_class']) if meta.get('body_class') else '<body>\n') + header
        + '<main id="main">\n' + fill(body).strip() + '\n</main>\n'
        + fill(partials['footer'])
        + '</body>\n</html>\n'
    )
    out_path = os.path.join(ROOT, rel)
    page = enhance_images(page, os.path.dirname(out_path))
    page = add_versions(page, root, versions)
    leftover = re.findall(r'\{\{\w+\}\}', page)
    if leftover:
        raise ValueError('%s: unknown placeholders %s' % (rel, sorted(set(leftover))))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(page)
    indexable = 'noindex' not in meta.get('robots', '')
    return out_path, (canonical if indexable else None)


def write_sitemap(urls):
    today = datetime.date.today().isoformat()
    def priority(u):
        if u == SITE_URL + '/':
            return '1.0'
        if '/services/' in u:
            return '0.9'
        if '/privacy' in u:
            return '0.3'
        return '0.7'
    rows = ''.join(
        '  <url>\n    <loc>%s</loc>\n    <lastmod>%s</lastmod>\n    <priority>%s</priority>\n  </url>\n' % (u, today, priority(u))
        for u in sorted(urls, key=lambda u: (u != SITE_URL + '/', u))
    )
    with open(os.path.join(ROOT, 'sitemap.xml'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n'
                '<!-- Generated by tools/build.py -->\n'
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows + '</urlset>\n')


# ---------------------------------------------------------------- checks
def check_links(paths):
    """Report local href/src targets that do not exist (case-sensitive) and missing #anchors."""
    problems = []
    ids_cache = {}

    def ids_of(path):
        if path not in ids_cache:
            ids_cache[path] = set(re.findall(r'\sid="([^"]+)"', read(path)))
        return ids_cache[path]

    for path in paths:
        text = read(path)
        for attr, url in re.findall(r'\s(href|src)="([^"]+)"', text):
            if url.startswith(('http:', 'https:', 'mailto:', 'tel:', 'data:', 'javascript:')) or url.startswith('/api/'):
                continue
            file_part, _, anchor = url.partition('#')
            file_part = file_part.split('?')[0]
            if file_part == '':
                target = path
            elif file_part.startswith('/'):
                target = os.path.join(ROOT, file_part.lstrip('/'))
            else:
                target = os.path.normpath(os.path.join(os.path.dirname(path), file_part))
            if file_part.endswith('/') or file_part == '':
                target = target if file_part == '' else os.path.join(target, 'index.html')
            # case-sensitive existence check
            rel = os.path.relpath(target, ROOT)
            exists = os.path.exists(target) and all(
                part in os.listdir(os.path.join(ROOT, *rel.split(os.sep)[:i]) or ROOT)
                for i, part in enumerate(rel.split(os.sep))
            )
            if not exists:
                problems.append('%s: missing %s' % (os.path.relpath(path, ROOT), url))
            elif anchor and target.endswith('.html') and anchor not in ids_of(target):
                problems.append('%s: missing anchor %s' % (os.path.relpath(path, ROOT), url))
    return problems


def main():
    year = datetime.date.today().year
    partials = {name: read(os.path.join(PARTIALS, name + '.html')) for name in ('head', 'header', 'footer')}
    versions = asset_versions()
    built, urls = [], []
    for dirpath, _, files in os.walk(SRC):
        for name in sorted(files):
            if name.endswith('.html'):
                path, url = build_page(os.path.join(dirpath, name), partials, year, versions)
                built.append(path)
                if url:
                    urls.append(url)
    write_sitemap(urls)
    for path in sorted(built):
        print('built', os.path.relpath(path, ROOT))
    print('built sitemap.xml (%d URLs)' % len(urls))
    if '--check' in sys.argv:
        problems = check_links(built)
        for p in problems:
            print('ERROR', p)
        if problems:
            sys.exit(1)
        print('links and images OK')


if __name__ == '__main__':
    main()
