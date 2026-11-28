#!/usr/bin/env python3
"""Make a review copy of the built site for a public preview link (GitHub Pages).

    python3 tools/build.py
    python3 tools/make_preview.py /path/to/output

The copy is the real site plus:
- a small "Design preview" label on every page,
- noindex on every page and a robots.txt that blocks search engines,
- the contact form switched off (the /api/contact endpoint only exists on the live site),
- no Cloudflare Turnstile.
"""
import glob
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = {'src', 'tools', '.git', '.github', 'README.md', '_headers', '_redirects',
        'robots.txt', 'sitemap.xml', '404.html', 'site.webmanifest'}

BADGE = '''<div class="preview-badge" role="note">Design preview for review &middot; not the live site</div>
<style>.preview-badge{position:fixed;left:12px;bottom:12px;z-index:9999;padding:7px 12px;border-radius:999px;background:rgba(22,32,43,.92);color:#fff;font:600 12px/1.2 Inter,system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none}</style>
<script>document.addEventListener('submit',function(e){var f=e.target;if(!f||f.id!=='contactForm')return;e.preventDefault();e.stopImmediatePropagation();var s=document.getElementById('form-status');if(s){s.textContent='The contact form is switched off in this preview. On the live site this sends your message to Metalist Expert.';s.className='form-status is-error';}},true);</script>
'''


def main(out):
    if os.path.exists(out):
        for name in os.listdir(out):
            if name == '.git':
                continue
            p = os.path.join(out, name)
            shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    else:
        os.makedirs(out)
    for name in os.listdir(ROOT):
        if name in SKIP or name.startswith('.'):
            continue
        src = os.path.join(ROOT, name)
        dst = os.path.join(out, name)
        shutil.copytree(src, dst) if os.path.isdir(src) else shutil.copy2(src, dst)
    redirect = os.path.join(out, 'services', 'consulting.html')
    if os.path.exists(redirect):
        os.remove(redirect)
    for path in glob.glob(os.path.join(out, '**', '*.html'), recursive=True):
        with open(path, encoding='utf-8') as f:
            s = f.read()
        s = re.sub(r'<meta name="robots" content="[^"]*">', '<meta name="robots" content="noindex, nofollow">', s)
        s = re.sub(r'<link rel="manifest" href="[^"]*">', '', s)
        s = s.replace('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>', '')
        s = re.sub(r'<div class="cf-turnstile"[^>]*></div>', '', s)
        s = s.replace('</body>', BADGE + '</body>')
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(s)
    with open(os.path.join(out, 'robots.txt'), 'w') as f:
        f.write('User-agent: *\nDisallow: /\n')
    open(os.path.join(out, '.nojekyll'), 'w').close()
    for keep in glob.glob(os.path.join(out, '**', '.gitkeep'), recursive=True):
        os.remove(keep)
    print('preview written to', out)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '_preview'))
