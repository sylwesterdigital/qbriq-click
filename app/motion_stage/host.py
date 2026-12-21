"""Local-first Flask host for the Personas motion studio."""
import json
import os
import secrets
import sqlite3
from pathlib import Path
from functools import wraps
from flask import Flask, g, jsonify, render_template, request, session
from werkzeug.security import generate_password_hash, check_password_hash

BASE = Path(__file__).resolve().parent
DEFAULTS = dict(mode='live', mirror=True, smoothing=.08, delay=.65, strength=1,head=1,
                face=1, hands=1, body=1, idle=.35, floor=True, skeleton=False,
                camera='portrait', background='#101520', fps=24, confidence=.55, voiceGain=1, rootMove=True, rootTurn=True, rootVertical=True, groundMode='ground', rootGain=1, rootDepth=1, rootHeight=1, funMode=False, funSurround=True, funRings=True, funGain=1, funColor='#49d9d1', funSnow=False, snowDensity=950, snowSize=.034, snowSpeed=.55, snowWind=.15, snowDrift=.4, snowOpacity=.86, snowColor='#e3f5ff', snowAudio=False, hairStyle='off', hairColor='#51382f', hairFit=1, hairStiffness=12, hairDamping=.25, softChest=False, softGain=.55, softFrequency=4, softDamping=.7, softDebug=False,
                hairOffset=-0.07, beltEnabled=False, beltRadius=0.2, beltDepth=0.72, beltThickness=0.055, beltColor='#d2ac4d', beltOffset=0.07, spikeCount=0, spikeLength=0.26, spikeColor='#d89dff', spikeStiffness=12, spikeDamping=0.24, spikeOffset=0, hoopCount=0, hoopRadius=0.39, hoopThickness=0.012, hoopColor='#45ffd8', hoopOffset=0.08, hoopInertia=3.5, wandMode='off', wandHand='Right', wandOffset=0, wandLength=0.46, wandColor='#ffce72', wandRate=70, wandLife=1.2, wandSize=0.035, wandSpread=0.65, toolOffset=0, funChristmas=False, treeCount=1, treeSize=1, treeTwinkle=True)
RANGES = dict(smoothing=(.02,1),delay=(0,3),strength=(0,1),head=(0,1),face=(0,1.5),hands=(0,1),body=(0,1),idle=(0,1),fps=(10,30),confidence=(.3,.9),voiceGain=(0,1.5),rootGain=(0,2),rootDepth=(0,2),rootHeight=(0,2),funGain=(.25,3),snowDensity=(100,3200),snowSize=(.012,.09),snowSpeed=(.15,2.4),snowWind=(-1.6,1.6),snowDrift=(0,1.5),snowOpacity=(.15,1),hairFit=(.65,1.4),hairStiffness=(2,30),hairDamping=(.05,.8),softGain=(0,1),softFrequency=(2.5,7),softDamping=(.35,1.2),
              hairOffset=(-0.25, 0.15), beltRadius=(0.1, 0.4), beltDepth=(0.45, 1.25), beltThickness=(0.015, 0.16), beltOffset=(-0.25, 0.3), spikeCount=(0, 24), spikeLength=(0.05, 0.6), spikeStiffness=(2, 30), spikeDamping=(0.05, 0.8), spikeOffset=(-0.2, 0.2), hoopCount=(0, 4), hoopRadius=(0.25, 0.8), hoopThickness=(0.006, 0.04), hoopOffset=(-0.35, 0.5), hoopInertia=(1.5, 7), wandOffset=(-0.25, 0.25), wandLength=(0.16, 0.85), wandRate=(10, 180), wandLife=(0.2, 4), wandSize=(0.012, 0.12), wandSpread=(0, 2), toolOffset=(-0.25, 0.25), treeCount=(1, 6), treeSize=(0.7, 1.4))

def clean_settings(data):
    if not isinstance(data,dict): return {}
    out={}
    for k,(lo,hi) in RANGES.items():
        v=data.get(k)
        if type(v) in (int,float) and lo<=v<=hi: out[k]=v
    for k in ('mirror','floor','skeleton','rootMove','rootTurn','rootVertical','funMode','funSurround','funRings','funSnow','snowAudio','softChest','softDebug','beltEnabled','funChristmas','treeTwinkle'):
        if type(data.get(k)) is bool: out[k]=data[k]
    for k,values in {'mode':('live','echo','responsive','hold'),'camera':('portrait','full','close'),'hairStyle':('off','short','medium','long'),'groundMode':('ground','air','free'),'wandMode':('off','sparks','smoke'),'wandHand':('Left','Right')}.items():
        if data.get(k) in values: out[k]=data[k]
    import re
    for k in ('background','funColor','snowColor','hairColor','beltColor','spikeColor','hoopColor','wandColor'):
        if isinstance(data.get(k),str) and re.fullmatch(r'#[0-9a-fA-F]{6}',data[k]): out[k]=data[k]
    return out

def create_app(test_config=None):
    app=Flask(__name__, instance_relative_config=True,
              instance_path=str(Path((test_config or {}).get("STAGE_INSTANCE", BASE / "instance")).resolve()))
    version="0.3.15"
    Path(app.instance_path).mkdir(parents=True,exist_ok=True)
    keyfile=Path(app.instance_path)/'secret.key'
    if not os.environ.get('PERSONAS_SECRET_KEY'):
        try:
            fd=os.open(keyfile,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,'w') as f: f.write(secrets.token_hex(32))
        except FileExistsError: pass
    app.config.update(SECRET_KEY=os.environ.get('PERSONAS_SECRET_KEY') or keyfile.read_text(),
        DATABASE=str(Path(app.instance_path)/'personas.sqlite3'), MAX_CONTENT_LENGTH=64*1024,
        SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE='Lax',
        SESSION_COOKIE_SECURE=os.environ.get('PERSONAS_HTTPS')=='1')
    if test_config: app.config.update(test_config)
    def db():
        if 'db' not in g:
            g.db=sqlite3.connect(app.config['DATABASE']); g.db.row_factory=sqlite3.Row
            g.db.execute('PRAGMA foreign_keys=ON')
        return g.db
    @app.teardown_appcontext
    def close(_):
        if 'db' in g: g.pop('db').close()
    with app.app_context():
        db().executescript('''CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, password TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS presets(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL, settings TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,name));
        CREATE TABLE IF NOT EXISTS interaction_sessions(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,seconds INTEGER NOT NULL, gestures INTEGER NOT NULL,mode TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);'''); db().commit()
    def error(message,status=400): return jsonify(error=message),status
    def current_user():
        return db().execute('SELECT id,username,settings FROM users WHERE id=?',(session.get('uid'),)).fetchone()
    def auth(fn):
        @wraps(fn)
        def wrapped(*a,**kw):
            if not current_user(): return error('Sign in to use this feature.',401)
            return fn(*a,**kw)
        return wrapped
    @app.before_request
    def csrf():
        if request.path == '/api/speech/transcribe' and request.method == 'POST':
            request.max_content_length=400*1024
        if request.path == '/api/recordings' and request.method == 'POST':
            request.max_content_length=24*1024*1024
        avatar_upload = request.path == '/api/avatars' and request.method == 'POST'
        if avatar_upload:
            request.max_content_length=162*1024*1024
            request.max_form_parts=70
        if request.method in ('POST','PUT','DELETE'):
            if avatar_upload:
                if request.mimetype != 'multipart/form-data': return error('Multipart upload required.',415)
            elif not request.is_json: return error('JSON required.',415)
            if not secrets.compare_digest(str(session.get('csrf','')),str(request.headers.get('X-CSRF-Token','!'))) or not session.get('csrf'):
                return error('Invalid CSRF token. Reload the page.',403)
    @app.after_request
    def headers(resp):
        resp.headers['X-Content-Type-Options']='nosniff'; resp.headers['X-Frame-Options']='DENY'
        resp.headers['Referrer-Policy']='no-referrer'; resp.headers['Permissions-Policy']='camera=(self), microphone=(self), on-device-speech-recognition=(self)'
        if request.path.startswith(('/api/', '/static/')) or request.path == '/': resp.headers['Cache-Control']='no-store'
        return resp
    def payload():
        data=request.get_json(silent=True); return data if isinstance(data,dict) else {}
    @app.get('/')
    def index(): return render_template('index.html', release_version=version)
    @app.get('/api/health')
    def health():
        db().execute('SELECT 1').fetchone()
        return jsonify(ok=True, version=version)
    @app.get('/api/bootstrap')
    def bootstrap():
        session.setdefault('csrf',secrets.token_hex(24)); session.setdefault('guest_motion',secrets.token_hex(24)); user=current_user()
        return jsonify(csrf=session['csrf'], user={'id':user['id'],'username':user['username']} if user else None,settings={**DEFAULTS,**(clean_settings(json.loads(user['settings'])) if user else {})})
    @app.post('/api/register')
    def register():
        data=payload(); username=data.get('username'); password=data.get('password')
        if not isinstance(username,str) or not isinstance(password,str): return error('Enter username and password.')
        username=username.strip()
        if not 3<=len(username)<=40 or not 8<=len(password)<=128: return error('Username: 3–40 characters. Password: 8–128 characters.')
        try:
            cur=db().execute('INSERT INTO users(username,password) VALUES(?,?)',(username,generate_password_hash(password))); db().commit()
        except sqlite3.IntegrityError: return error('Username already taken.',409)
        guest=session.get('guest_motion');session.clear();session['guest_motion']=guest or secrets.token_hex(24);session['uid']=cur.lastrowid;session['csrf']=secrets.token_hex(24)
        return bootstrap()
    @app.post('/api/login')
    def login():
        data=payload(); u=data.get('username'); p=data.get('password')
        if not isinstance(u,str) or not isinstance(p,str) or len(p)>128: return error('Invalid credentials.',401)
        user=db().execute('SELECT * FROM users WHERE username=?',(u.strip(),)).fetchone()
        if not user or not check_password_hash(user['password'],p): return error('Invalid credentials.',401)
        guest=session.get('guest_motion');session.clear();session['guest_motion']=guest or secrets.token_hex(24);session['uid']=user['id'];session['csrf']=secrets.token_hex(24);return bootstrap()
    @app.post('/api/logout')
    def logout():
        guest=session.get('guest_motion');session.clear();session['guest_motion']=guest or secrets.token_hex(24);return bootstrap()
    @app.put('/api/settings')
    @auth
    def settings():
        data={**DEFAULTS,**clean_settings(json.loads(current_user()['settings'])),**clean_settings(payload())}
        db().execute('UPDATE users SET settings=? WHERE id=?',(json.dumps(data),session['uid']));db().commit();return jsonify(settings=data)
    @app.route('/api/presets',methods=['GET','POST'])
    @auth
    def presets():
        if request.method=='GET':
            rows=db().execute('SELECT id,name,settings,created_at FROM presets WHERE user_id=? ORDER BY name',(session['uid'],)).fetchall()
            return jsonify(presets=[{**dict(r),'settings':json.loads(r['settings'])} for r in rows])
        data=payload();name=data.get('name');
        if not isinstance(name,str) or not 1<=len(name.strip())<=60: return error('Enter a preset name (1–60 characters).')
        if db().execute('SELECT COUNT(*) FROM presets WHERE user_id=?',(session['uid'],)).fetchone()[0]>=100 and not db().execute('SELECT 1 FROM presets WHERE user_id=? AND name=?',(session['uid'],name.strip())).fetchone(): return error('Preset limit reached.')
        db().execute('INSERT INTO presets(user_id,name,settings) VALUES(?,?,?) ON CONFLICT(user_id,name) DO UPDATE SET settings=excluded.settings',(session['uid'],name.strip(),json.dumps({**DEFAULTS,**clean_settings(data.get('settings'))})));db().commit();return jsonify(ok=True)
    @app.delete('/api/presets/<int:pid>')
    @auth
    def delete_preset(pid):
        db().execute('DELETE FROM presets WHERE id=? AND user_id=?',(pid,session['uid']));db().commit();return jsonify(ok=True)
    @app.route('/api/sessions',methods=['GET','POST'])
    @auth
    def sessions():
        if request.method=='GET': return jsonify(sessions=[dict(r) for r in db().execute('SELECT id,seconds,gestures,mode,created_at FROM interaction_sessions WHERE user_id=? ORDER BY id DESC LIMIT 30',(session['uid'],))])
        d=payload(); seconds=d.get('seconds'); gestures=d.get('gestures');mode=d.get('mode')
        if type(seconds)!=int or not 0<=seconds<=86400 or type(gestures)!=int or not 0<=gestures<=100000 or mode not in ('live','echo','responsive','hold'): return error('Invalid session summary.')
        db().execute('INSERT INTO interaction_sessions(user_id,seconds,gestures,mode) VALUES(?,?,?,?)',(session['uid'],seconds,gestures,mode));db().commit();return jsonify(ok=True)
    @app.delete('/api/sessions')
    @auth
    def clear_sessions(): db().execute('DELETE FROM interaction_sessions WHERE user_id=?',(session['uid'],));db().commit();return jsonify(ok=True)
    from motion_stage.personas.recordings import install
    install(app,db,error)
    from motion_stage.personas.avatars import install as install_avatars
    install_avatars(app,db,error)
    from motion_stage.personas.speech import install as install_speech
    install_speech(app,error)
    return app

if __name__=='__main__': create_app().run(host='127.0.0.1',port=int(os.environ.get('PORT',8765)),debug=False)
