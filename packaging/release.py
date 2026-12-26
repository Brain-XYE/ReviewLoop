"""Run from project root after package:win. Creates local candidates only."""
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile, ZIP_DEFLATED
import subprocess, re, json, posixpath

def check(ok, item):
    if not ok:
        raise ValueError(item)

def scan(path):
    with ZipFile(path) as z:
        names = z.namelist()
        check(z.testzip() is None and len(names)==len(set(n.casefold() for n in names)), path)
        for n in names:
            check(not n.startswith('/') and '\\' not in n and ':' not in n and '..' not in n.split('/'), n)
            check(not re.search(r'(?i)(^|/)(\.review|\.git|\.local|\.codex|\.test-data|audit|attachments|\.env[^/]*|session\.json|config\.toml|HANDOFF\.md|[^/]*_INTERNAL\.md)(/|$)|\.(db\b|sqlite3?|log|map|jsonl|pem|key|pdf|pptx?|docx?)$', n), n)
            if n.endswith('/') or n=='app/node.exe':
                continue
            b=z.read(n)
            check(not re.search(rb'(?i)[a-z]:[\\/]+Users[\\/]+|#pair=[0-9a-f]{64}|BEGIN (?:RSA |OPENSSH )?PRIVATE KEY|sk-proj-[a-zA-Z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}',b),n)
            if n.endswith('.md') and ('/docs/' in n or n.startswith('docs/') or n=='README.md'):
                for link in re.findall(r'\]\(([^)]+)\)',b.decode()):
                    if '://' not in link:
                        check(posixpath.normpath(posixpath.join(posixpath.dirname(n),link)) in names,link)
        print(path,len(names),'entries',sum(x.endswith(('.woff','.woff2','.ttf')) for x in names),'fonts')

version=json.loads(Path('package.json').read_bytes())['version']
check(version=='1.0.0',version)
directory=Path('release')
win=directory/f'ReviewLoop-{version}-win-x64.zip'
src=directory/f'ReviewLoop-{version}-source.zip'
scan(win)
files=Path('packaging/source-files.txt').read_text(encoding='utf8').splitlines()
required={'LICENSE','LICENSE.StudyLoop','skills/review-loop/LICENSE','THIRD_PARTY_NOTICES.txt','packaging/LICENSE.Node','packaging/LICENSE.KaTeX-Fonts'}
check(required.issubset(files),'missing license or notice')
upstream=Path('LICENSE.StudyLoop').read_bytes()
check(b'Copyright (c) 2026 DarthSea' in upstream,'StudyLoop copyright')
mit=upstream.replace(b'2026 DarthSea',b'2026 Brain-XYE')
for path in ['LICENSE','skills/review-loop/LICENSE']:
    check(Path(path).read_bytes()==mit,path)
check(json.loads(Path('package.json').read_bytes())['license']=='MIT','package license')
check(json.loads(Path('package-lock.json').read_bytes())['packages']['']['license']=='MIT','lock license')
with ZipFile(win) as z:
    check(json.loads(z.read('app/package.json'))['license']=='MIT','app license')
    check(json.loads(z.read('app/package.json'))['version']==version,'version')
    node=Path(subprocess.check_output(['node','-p','process.execPath'],text=True).strip())
    check(z.read('app/node.exe')==node.read_bytes(),'node')
    for n in files:
        target=None
        if n.startswith(('skills/','server/','docs/')) or n in ('CHANGELOG.md','THIRD_PARTY_NOTICES.txt','LICENSE','LICENSE.StudyLoop'):
            if n not in ('docs/home.png','docs/DEVELOPERS.md'):
                target='app/'+n
        if n.startswith('examples/river/'):
            target=n
        if n.startswith('packaging/LICENSE.'):
            target='app/'+Path(n).name
        if n in ('packaging/setup.mjs','packaging/使用说明.txt'):
            target='README.txt' if n.endswith('.txt') else Path(n).name
        if target:
            check(z.read(target)==Path(n).read_bytes(),target)
with ZipFile(src,'w',ZIP_DEFLATED) as z:
    for n in files:
        p=Path(n)
        check(p.is_file() and p.resolve().is_relative_to(Path.cwd()) and not p.is_symlink(),n)
        z.write(p,n)
scan(src)
with ZipFile(src) as z:
    check(z.namelist()==files,'manifest')
    for n in files:
        check(z.read(n)==Path(n).read_bytes(),n)
sums=''.join(sha256(p.read_bytes()).hexdigest()+'  '+p.name+'\n' for p in (win,src))
(directory/'SHA256SUMS.txt').write_text(sums,encoding='ascii')
print(sums)
