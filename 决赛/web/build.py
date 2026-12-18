"""Package the same Python business rules for a static, browser-only experience."""
import hashlib
import json
import shutil
import sys
import tarfile
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_SHA = '89d5d952675eb08e11286e52c7238f1248ce71726e896db9703e73bef23dc343'


def build(tgz, dest):
    if hashlib.sha256(tgz.read_bytes()).hexdigest() != RUNTIME_SHA:
        raise ValueError('请提供原版 pyodide-0.27.7.tgz')
    dest.mkdir(exist_ok=True, parents=True)
    runtime = dest / 'runtime'
    runtime.mkdir(exist_ok=True)
    with tarfile.open(tgz) as ar:
        for file in ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'pyodide-lock.json', 'python_stdlib.zip']:
            (runtime/file).write_bytes(ar.extractfile('package/' + file).read())
    for name in ['bridge.js', 'worker.js', 'NOTICE.txt']:
        shutil.copyfile(ROOT/'web'/name, dest/name)
    html = (ROOT/'index.html').read_text()
    (dest/'index.html').write_text(html.replace('<script defer', '<script defer src="/bridge.js"></script>\n<script defer', 1))
    for directory in ['static', 'data']:
        (dest/directory).mkdir(exist_ok=True)
    for p in list((ROOT/'static').glob('*.js')) + list((ROOT/'static').glob('*.css')):
        shutil.copyfile(p, dest/'static'/p.name)
    for name in ['public.json', 'pilot_orders.csv', 'pilot_mapping.csv']:
        shutil.copyfile(ROOT/'data'/name, dest/'data'/name)
    # Export only the shared router, without any HTTP server, network access or credentials.
    source = (ROOT/'server.py').read_text()
    api = 'import threading\n' + source[source.index('from core.'):source.index('class Handler(')]
    api = api[:api.index('ROOT =')] + api[api.index('MODEL_SLOTS ='):]
    api = api.replace('get_llm_config() if data.get("use_model") is True else {}', '{}')
    with ZipFile(dest/'rules.zip', 'w', compression=ZIP_DEFLATED) as z:
        for p in list((ROOT/'core').glob('*.py')) + [ROOT/'generate_deliverables.py', ROOT/'data/pilot_orders.csv', ROOT/'data/pilot_mapping.csv']:
            z.write(p, p.relative_to(ROOT))
        z.writestr('router.py', api)


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(sys.argv[2]))
