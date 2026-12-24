#!/usr/bin/env bash
# qbriq.click · drop trusted QBRIQ_CLICK_RELEASE_vX.Y.Z.zip archives in updates/
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
for python in python3.12 python3.13 python3.14 python3.11 python3.10 python3; do
  if command -v "$python" >/dev/null && "$python" -c 'import sys; assert sys.version_info >= (3,10)' 2>/dev/null; then
    exec "$python" -B - "$ROOT" "$@" <<'QBRIQ_PY'
from __future__ import annotations
import argparse, codecs, datetime, fcntl, hashlib, json, os, re, secrets, selectors, shlex, shutil, signal, stat, subprocess, sys, tempfile, time, urllib.request, zipfile
from pathlib import Path
VERSION='0.1.10'
ROOT=Path(sys.argv[1]).resolve()
ARGS=sys.argv[2:]
os.chdir(ROOT)
os.umask(0o077)
STATE=ROOT/'.qbriq'
UPDATES=ROOT/'updates'
WATCH='watch-updates.sh'
REPO='git@github.com:sylwesterdigital/qbriq-click.git'
HOST=os.getenv('QBRIQ_SSH_HOST','root@46.62.232.64')
PORT=os.getenv('QBRIQ_SSH_PORT','333')
ZIP=re.compile(r'QBRIQ_CLICK_RELEASE_v((?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4}))\.zip')
MINIMUM={'app/.gitignore','app/version.json','app/requirements.txt','app/run.sh','app/model.py','app/worker.py','app/studio.py',
         'app/local.py','app/media.py','app/static/index.html','app/static/studio.js','app/static/tools.js',
         'app/static/style.css','app/deploy/install.py','app/tests/test_studio.py','app/README.md',WATCH}
class Invalid(Exception):pass

# ANSI colours only on interactive terminals; plain timestamps in persistent logs.
COLOUR=sys.stdout.isatty() and os.getenv('NO_COLOR') is None and os.getenv('TERM','')!='dumb'
PALETTE={'INFO':'','STEP':'','OK':'\033[32m','WARN':'\033[33m','FAIL':'\033[31m','CYCLE':''}
RESET='\033[0m'

def say(msg,level='INFO'):
    timestamp=datetime.datetime.now().astimezone().isoformat(timespec='seconds')
    line=f'{timestamp}  [{level:<5}] {msg}'
    coloured=(f'{PALETTE[level]}'+line+RESET) if COLOUR and PALETTE.get(level) else line
    print(coloured,flush=True)
    with (STATE/'watch.log').open('a') as f:f.write(line+'\n')

def cycle(message):
    print('',flush=True)
    say(message,'CYCLE')

def step(message):say(message,'STEP')
def ok(message):say(message,'OK')
def warn(message):say(message,'WARN')
def fail(message):say(message,'FAIL')

def check(value,message):
    if not value:raise RuntimeError(message)
def require(value,message):
    if not value:raise Invalid(message)
def vt(ver):return tuple(map(int,ver.split('.')))
def sha(b):return hashlib.sha256(b).hexdigest()
def atomic(path,payload,mode=0o600):
    temp=path.with_name('.'+path.name+'-'+secrets.token_hex(5))
    temp.write_bytes(payload)
    temp.chmod(mode)
    temp.replace(path)

def call(args,stdin=None,timeout=90,env=None):
    start=time.monotonic()
    with subprocess.Popen([str(a) for a in args],cwd=ROOT,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                          env={**os.environ,'GIT_TERMINAL_PROMPT':'0',**(env or {})}) as proc:
        try:
            while True:
                remaining=timeout-(time.monotonic()-start)
                if remaining<=0:raise subprocess.TimeoutExpired(args,timeout)
                try:
                    out,err=proc.communicate(input=stdin,timeout=min(10,remaining))
                    break
                except subprocess.TimeoutExpired:
                    stdin=None
                    say(f'{args[0]} running · {int(time.monotonic()-start)}s elapsed')
            p=subprocess.CompletedProcess(args,proc.returncode,out,err)
        except BaseException:
            proc.kill();proc.wait();raise
    check(p.returncode==0,f'{args[0]} failed\n'+(p.stdout+p.stderr)[-1500:])
    return p.stdout.strip()

UPDATE_MIN_FREE=1024**3

def update_space_problem():
    # The release has not been installed yet. This early read-only check
    # prevents staging, provisioning and regression storms on a full disk.
    try:
        locations=[('release/runtime',STATE),('test temporary files',Path(tempfile.gettempdir()))]
        seen=set()
        for label,path in locations:
            device=path.stat().st_dev
            if device in seen:continue
            seen.add(device)
            free=shutil.disk_usage(path).free
            if free<UPDATE_MIN_FREE:
                return f'{label}: {free/1024**3:.2f} GiB available; at least 1.00 GiB required'
    except OSError:
        return 'Could not measure writable update/test volumes'
    return None

def watcher_version(payload):
    data=payload.decode()
    match=re.search(r"^VERSION='(\d+\.\d+\.\d+)'$",data,re.M)
    code=re.search(r"<<'QBRIQ_PY'\n(.*?)\nQBRIQ_PY\n",data,re.S)
    require(match and code,'Malformed watcher')
    compile(code.group(1),WATCH,'exec')
    return match[1]

def file_ok(name):
    if name in ('manifest.json',WATCH,'app/.gitignore'):return True
    parts=name.split('/')
    return (len(parts)>1 and parts[0]=='app' and len(name)<200 and
        all(re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9._-]*',part) and part!='__pycache__' for part in parts[1:]) and
        Path(name).suffix.lower() in {'.py','.json','.md','.js','.css','.svg','.jpg','.jpeg','.mp3','.webp','.png','.txt','.woff','.woff2','.sh','.html','.ico','.mjs'})

def unpack(archive,stage):
    require(not archive.is_symlink() and archive.is_file(),'Release must be a regular file')
    require(archive.stat().st_size<=64*1024**2,'ZIP over 64 MiB')
    ver=ZIP.fullmatch(archive.name)[1]
    try:
        with zipfile.ZipFile(archive) as z:
            entries=z.infolist()
            names=[x.filename for x in entries]
            require(len(entries)<=500 and sum(x.file_size for x in entries)<=150*1024**2,'Archive too large')
            require(len(names)==len({n.casefold() for n in names}),'Duplicate ZIP entries')
            require(MINIMUM|{'manifest.json'}<=set(names),'Required files missing')
            for f in entries:
                mode=f.external_attr>>16
                require(file_ok(f.filename) and not f.is_dir() and stat.S_IFMT(mode) in (0,stat.S_IFREG),
                        'Unexpected or unsafe path '+f.filename)
            m=json.loads(z.read('manifest.json'))
            require(m['format']==1 and m['project']=='qbriq-click' and m['version']==ver,'Manifest does not match filename')
            require(set(m['sha256'])==set(names)-{'manifest.json'},'Unlisted archive content')
            for name in names:
                data=z.read(name)
                require(name=='manifest.json' or sha(data)==m['sha256'][name],'Checksum mismatch '+name)
                if name.endswith('.py'):compile(data,name,'exec')
                dest=stage/name
                dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes(data)
                dest.chmod(0o755 if name.endswith('.sh') else 0o644)
            meta=json.loads((stage/'app/version.json').read_bytes())
            require(meta['project']==m['project'] and meta['version']==ver,'App version mismatch')
            if vt(ver)>=vt('0.2.41'):
                require({'app/ABOUT.md','app/CHANGELOG.md'}<=set(names),'Missing About or release history')
                notes=(stage/'app/CHANGELOG.md').read_text(encoding='utf-8')
                require(notes.splitlines()[2]=='## v'+ver if len(notes.splitlines())>3 else False,'Missing current release notes')
                changes=notes.split('## v'+ver+'\n',1)[1].split('\n## ',1)[0]
                require(any(line.startswith('- ') and len(line)>3 for line in changes.splitlines()),'Empty release notes')
                for line in changes.splitlines():
                    if line.startswith('- '):say('Release '+ver+' · '+line[2:])
            new=(stage/WATCH).read_bytes()
            w=watcher_version(new)
            require(w==m['watcher'] and vt(w)>=vt(VERSION),'Watcher downgrade or wrong version')
            require(w!=VERSION or (ROOT/WATCH).read_bytes()==new,'A changed watcher requires a new watcher version')
            call(['bash','-n',stage/WATCH])
            call(['bash','-n',stage/'app/run.sh'])
            if shutil.which('node'):
                for js in ('studio.js','tools.js'):call(['node','--check',stage/'app/static'/js])
            return m
    except (zipfile.BadZipFile,KeyError,TypeError,ValueError,SyntaxError,UnicodeError,RuntimeError) as exc:
        raise Invalid(str(exc)) from exc

def read_installed():
    if not (ROOT/'manifest.json').exists():return None
    m=json.loads((ROOT/'manifest.json').read_bytes())
    check(m['project']=='qbriq-click' and ZIP.fullmatch('QBRIQ_CLICK_RELEASE_v'+m['version']+'.zip'),'Unexpected installed manifest')
    return m

def intact(m):
    if not m:
        check(not (ROOT/'app').exists(),'Unmanaged app/ already exists. Move it aside first.')
        return
    check(not (ROOT/'app').is_symlink(),'Refusing a linked app/')
    for name,digest in m['sha256'].items():
        f=ROOT/name
        check(file_ok(name) and not f.is_symlink() and f.is_file() and sha(f.read_bytes())==digest,
              'Local file changed or missing. Save your edits first: '+name)
    for f in (ROOT/'app').rglob('*'):
        check(not f.is_symlink(),'Unexpected symlink '+str(f))
        if f.is_file() and f.name!='.DS_Store' and '__pycache__' not in f.parts:
            check(f.relative_to(ROOT).as_posix() in m['sha256'],'Unknown file under app/: '+str(f))

def install(stage,m):
    old=read_installed()
    intact(old)
    backup=STATE/'previous'/(str(time.time_ns()))
    backup.mkdir(parents=True)
    for name in (WATCH,'manifest.json'):
        if (ROOT/name).exists():shutil.copy2(ROOT/name,backup/name)
    if old:(ROOT/'app').rename(backup/'app')
    try:
        (stage/'app').rename(ROOT/'app')
        atomic(ROOT/'manifest.json',(stage/'manifest.json').read_bytes(),0o644)
        atomic(ROOT/WATCH,(stage/WATCH).read_bytes(),0o755)
        intact(m)
    except BaseException:
        if (ROOT/'app').exists():(ROOT/'app').rename(backup/'failed')
        if old:(backup/'app').rename(ROOT/'app')
        for name in (WATCH,'manifest.json'):
            if (backup/name).exists():os.replace(backup/name,ROOT/name)
            else:(ROOT/name).unlink(missing_ok=True)
        raise
    ok('Installed local release v'+m['version'])

def git(*args):return call(['git',*args],timeout=180)
def preflight():
    check((ROOT/'.git').is_dir(),'Run at the qbriq-click Git root')
    check(git('branch','--show-current')=='main','Switch to main before deploying')
    for flags in ([],['--push']):
        check(git('remote','get-url',*flags,'origin') in (REPO,'ssh://git@github.com/sylwesterdigital/qbriq-click.git'),
              'Unexpected origin. Expected '+REPO)
    check(not git('diff','--cached','--name-only'),'Commit or unstage other work first.')
    check(not git('ls-files','--','.qbriq','updates'),'Remove tracked private runtime folders before deployment.')
    remote=git('ls-remote','origin','refs/heads/main')
    if remote:
        git('fetch','--no-tags','origin','main')
        git('merge-base','--is-ancestor','FETCH_HEAD','HEAD')
    ssh('test "$(id -u)" -eq 0; command -v systemctl; python3 -c "import sys; assert sys.version_info >= (3,10)"')

OPTIONS=['-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=12']
def ssh(cmd,timeout=120):
    check(re.fullmatch(r'[A-Za-z0-9_.-]+@[a-zA-Z0-9_.-]+',HOST) and PORT.isdigit() and 0<int(PORT)<65536,
          'Invalid QBRIQ_SSH_HOST or QBRIQ_SSH_PORT')
    return call(['ssh','-p',PORT,*OPTIONS,HOST,'bash','-se'],'set -euo pipefail\n'+cmd+'\n',timeout=timeout)

def ssh_live(cmd,timeout=1800):
    """Stream remote deployment progress immediately; never allocate a remote TTY."""
    check(re.fullmatch(r'[A-Za-z0-9_.-]+@[a-zA-Z0-9_.-]+',HOST) and PORT.isdigit() and 0<int(PORT)<65536,
          'Invalid QBRIQ_SSH_HOST or QBRIQ_SSH_PORT')
    argv=['ssh','-p',PORT,*OPTIONS,HOST,'bash','-se']
    stream(argv,('set -euo pipefail\n'+cmd+'\n').encode(),timeout)

def stream(argv,payload=b'',timeout=900,env=None):
    proc=subprocess.Popen(argv,cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT,bufsize=0,env={**os.environ,'GIT_TERMINAL_PROMPT':'0','PYTHONUNBUFFERED':'1',**(env or {})})
    # The deployment script is short and contains no secrets; SSH receives it via stdin.
    try:
        proc.stdin.write(payload)
        proc.stdin.close()
        selector=selectors.DefaultSelector()
        selector.register(proc.stdout,selectors.EVENT_READ)
        decoder=codecs.getincrementaldecoder('utf-8')('replace')
        pending=''
        recent=[]
        started=time.monotonic()
        last=started
        deadline=started+timeout
        def emit(line):
            line=line.rstrip('\r')
            if not line:return
            recent.append(line)
            if len(recent)>30:recent.pop(0)
            match=re.search(r'\[(OK|WARN|FAIL|STEP|INFO|CYCLE)\s*\]',line)
            level=match.group(1) if match else 'INFO'
            prefix=PALETTE.get(level,'')
            print(prefix+line+RESET if COLOUR and prefix else line,flush=True)
            with (STATE/'watch.log').open('a') as log:log.write(line+'\n')
        while selector.get_map():
            remaining=deadline-time.monotonic()
            if remaining<=0:raise TimeoutError('Operation timed out after '+str(timeout)+' seconds')
            if time.monotonic()-last>=10:
                say(f'Operation running · {int(time.monotonic()-started)}s elapsed')
                last=time.monotonic()
            events=selector.select(min(remaining,1))
            for key,_ in events:
                data=os.read(key.fd,65536)
                if not data:
                    selector.unregister(key.fileobj)
                    pending+=decoder.decode(b'',final=True)
                    if pending:emit(pending)
                    continue
                pending+=decoder.decode(data)
                while '\n' in pending:
                    line,pending=pending.split('\n',1)
                    emit(line)
        rc=proc.wait(timeout=max(1,deadline-time.monotonic()))
        check(rc==0,'Operation failed (exit '+str(rc)+')\n'+'\n'.join(recent[-12:]))
    except BaseException:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        raise
    finally:
        proc.stdout.close()

def public(ver):
    with urllib.request.urlopen('https://qbriq.click/api/health?check='+str(time.time_ns()),timeout=25) as r:
        data=json.load(r)
    check(data['project']=='qbriq-click' and data['ok'] and data['worker'] and data['version']==ver,'Public version check failed')

def deploy(m):
    ver=m['version']
    intact(m)
    step('Checking GitHub main and SSH access')
    preflight()
    remote='/var/tmp/qbriq-stage-'+secrets.token_hex(12)
    with tempfile.TemporaryDirectory(dir=STATE) as scratch:
        copy=Path(scratch)
        for name in ['manifest.json',*m['sha256']]:
            (copy/name).parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(ROOT/name,copy/name)
        ssh('mkdir -m 700 '+remote)
        try:
            call(['scp','-r','-P',PORT,*OPTIONS,copy/'app',copy/'manifest.json',HOST+':'+remote+'/'],timeout=240)
            settings=''
            for k in ('QBRIQ_EXPECTED_IP','QBRIQ_CERTBOT_EMAIL','QBRIQ_CERTBOT_ACCOUNT','QBRIQ_AGREE_TOS'):
                if os.getenv(k):settings+='export '+k+'='+shlex.quote(os.environ[k])+'\n'
            step('Running read-only Ubuntu preflight before installation')
            command='cd '+remote+'\n'
            for name in ('manifest.json','app/deploy/install.py'):
                command+="echo '"+sha((copy/name).read_bytes())+"  "+name+"' | sha256sum -c -\n"
            ssh_live(settings+command+'python3 -u app/deploy/install.py --dry-run --stage '+remote+' --version '+ver,timeout=240)
            step('Installing QBRIQ on Ubuntu and verifying trusted TLS')
            ssh_live(settings+command+'python3 -u app/deploy/install.py --stage '+remote+' --version '+ver,timeout=1800)
            public(ver)
        finally:
            try:ssh('rm -rf -- '+remote)
            except Exception as e:say('Remote stage retained: '+str(e))
    intact(m)
    check(not git('diff','--cached','--name-only'),'Unrelated changes are staged. Git publishing stopped.')
    git('add','-A','--','app',WATCH,'manifest.json')
    if git('diff','--cached','--name-only'):
        git('commit','-m','Release qbriq.click v'+ver,'--','app',WATCH,'manifest.json')
    head=git('rev-parse','HEAD')
    git('push','origin','HEAD:refs/heads/main')
    check(git('ls-remote','origin','refs/heads/main').split()[0]==head,'GitHub verification failed')
    atomic(STATE/'deployed',ver.encode())
    ok('Verified https://qbriq.click/ and GitHub main '+head[:12])

def archive_to(path,category):
    target=UPDATES/category/path.name
    if target.exists():target=target.with_name(str(time.time_ns())+'-'+path.name)
    path.rename(target)

def main():
    parser=argparse.ArgumentParser(description='qbriq.click trusted release watcher')
    for arg in ('once','dry-run','serve','deploy','status','tail','diagnose','rollback'):
        parser.add_argument('--'+arg,action='store_true')
    parser.add_argument('--interval',type=int,default=3)
    args=parser.parse_args(ARGS)
    check(args.interval>=1,'Use a positive interval.')
    check(not (args.serve and (args.once or args.dry_run)),'Use --serve in continuous mode')
    for p in (STATE,UPDATES,UPDATES/'processed',UPDATES/'rejected',UPDATES/'superseded'):
        check(not p.is_symlink(),'Refusing symlink '+str(p))
        p.mkdir(exist_ok=True)
    STATE.chmod(0o700)
    if args.tail:
        if (STATE/'watch.log').exists():print('\n'.join((STATE/'watch.log').read_text().splitlines()[-60:]))
        return 0
    def deployed():return (STATE/'deployed').read_text() if (STATE/'deployed').exists() else 'none'
    if args.status:
        say(f"Watcher v{VERSION} · installed {(read_installed() or {}).get('version','none')} · last published {deployed()}")
        return 0
    if args.diagnose:
        say(ssh("systemctl status qbriq-click qbriq-click-worker --no-pager -n 8 || true; nginx -t; p=/var/www/qbriq.click/.backend-port; if test -f \"$p\"; then port=$(cat \"$p\"); else port=18767; fi; case \"$port\" in *[!0-9]*|'') echo 'Invalid QBRIQ backend port'; exit 1;; esac; curl -fsS -H 'Host: qbriq.click' \"http://127.0.0.1:$port/api/health\""))
        return 0
    lock=(STATE/'watch.lock').open('a')
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:raise RuntimeError('Watcher already running')
    if args.rollback:
        say(ssh('python3 /var/www/qbriq.click/current/deploy/install.py --rollback',timeout=300))
        say('Previous server code restored. Git and persistent data unchanged.')
        return 0
    if not args.dry_run:
        atomic(STATE/'.gitignore',b'*\n')
        if not (UPDATES/'.gitignore').exists():
            atomic(UPDATES/'.gitignore',b'*\n')
    cycle('qbriq.click watcher v'+VERSION+' · '+('deploy to qbriq.click + GitHub' if args.deploy and not args.dry_run else 'local')+' · '+str(UPDATES))
    server=None
    attempted=set()
    observed={}
    cycle_number=0
    space_blocked=None
    def stop():
        nonlocal server
        if server and server.poll() is None:
            server.terminate()
            try:server.wait(12)
            except subprocess.TimeoutExpired:server.kill();server.wait()
        server=None
    def interrupt(*args):raise KeyboardInterrupt()
    signal.signal(signal.SIGTERM,interrupt)
    try:
        while True:
            m=read_installed()
            installed=vt(m['version'] if m else '0.0.0')
            ready=[]
            for path in UPDATES.glob('*.zip'):
                match=ZIP.fullmatch(path.name)
                if not match:continue
                version=vt(match[1])
                if version<=installed and not args.dry_run:
                    archive_to(path,'superseded')
                    continue
                stamp=(path.lstat().st_size,path.lstat().st_mtime_ns)
                if args.once or args.dry_run or observed.get(path)==stamp:
                    ready.append((version,path))
                observed[path]=stamp
            failed=False
            if ready and not args.dry_run:
                space_issue=update_space_problem()
                if space_issue:
                    blocked=max(ready)[1].name
                    if blocked!=space_blocked:
                        warn('Update paused · '+blocked+' · '+space_issue+'. Free disk space; the watcher will resume automatically. Existing Studio stays available.')
                    space_blocked=blocked
                    ready=[]
                    failed=True
                elif space_blocked:
                    ok('Physical disk space recovered · resuming update')
                    space_blocked=None
            if ready:
                _,archive=max(ready)
                try:
                    cycle_number+=1
                    cycle(f'Update cycle {cycle_number} · release {archive.name}')
                    step('Checking '+archive.name)
                    with tempfile.TemporaryDirectory(dir=STATE) as folder:
                        stage=Path(folder)
                        new=unpack(archive,stage)
                        ok('Manifest, checksums and syntax verified')
                        if args.dry_run:return 0
                        step('Running offline regression suite (provisioning runtime if needed)')
                        stream(['bash',str(stage/'app/run.sh'),'--test'],env={'QBRIQ_VENV':str(STATE/'venv')},timeout=900)
                        ok('Offline regression suite passed')
                        stop()
                        install(stage,new)
                        m=new
                        archive_to(archive,'processed')
                    if vt(m['watcher'])>vt(VERSION) and not args.once:
                        step('Restarting with watcher v'+m['watcher'])
                        os.execv('/bin/bash',['bash',str(ROOT/WATCH),*ARGS])
                except Invalid as e:
                    failed=True
                    fail('REJECTED '+str(e))
                    if not args.dry_run:archive_to(archive,'rejected')
                except Exception as e:
                    failed=True
                    fail('Install failed · '+str(e))
                    if not args.once:time.sleep(20)
            elif args.dry_run:
                warn('No release ZIP in updates/')
                return 1
            if args.serve and m and not server:
                step('Starting local Studio service')
                server=subprocess.Popen(['bash',str(ROOT/'app/run.sh')],cwd=ROOT)
            if server and server.poll() is not None:
                raise RuntimeError('Local app exited. Check the messages above.')
            if args.deploy and m and not failed and deployed()!=m['version'] and m['version'] not in attempted:
                attempted.add(m['version'])
                try:
                    cycle_number+=1
                    cycle(f'Deployment cycle {cycle_number} · v{m["version"]}')
                    deploy(m)
                except Exception as e:
                    fail('Deployment stopped · '+str(e)+' · fix the cause and restart with --deploy to retry')
                    failed=True
            if args.once:return int(failed or not m)
            time.sleep(args.interval)
    finally:stop()

if __name__=='__main__':
    try:sys.exit(main())
    except KeyboardInterrupt:
        print('\nWatcher stopped',flush=True)
    except Exception as e:
        print('\033[31m[FAIL]\033[0m' if sys.stderr.isatty() and os.getenv('NO_COLOR') is None else '[FAIL]',str(e),file=sys.stderr)
        sys.exit(1)
QBRIQ_PY
  fi
done
echo 'Python 3.10 or newer required. On macOS run brew install python@3.12' >&2
exit 1
