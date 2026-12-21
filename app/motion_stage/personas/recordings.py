"""Versioned motion sessions, owned by a profile or a signed guest session."""
import json, math, re, secrets

MAX_BYTES = 24 * 1024 * 1024
MAX_FRAMES = 4501

def vector(v,n,limit=10000):
    return isinstance(v,list) and len(v)==n and all(type(x) in (int,float) and abs(x)<=limit for x in v)

def quat(v):
    return vector(v,4,1.001) and .98 <= sum(x*x for x in v) <= 1.02

def validate(d):
    if not isinstance(d,dict) or d.get('format')!='personas.motion' or d.get('version')!=1: raise ValueError('Unsupported motion format/version')
    bones=d.get('bones'); frames=d.get('frames'); captions=d.get('captions')
    if not isinstance(bones,list) or not 1<=len(bones)<=100 or not isinstance(frames,list) or not 1<=len(frames)<=MAX_FRAMES: raise ValueError('Invalid bone or frame count')
    names=set()
    for i,b in enumerate(bones):
        if not isinstance(b,dict) or not isinstance(b.get('name'),str) or not re.fullmatch(r'[A-Za-z0-9_]{1,80}',b['name']) or b['name'] in names: raise ValueError('Invalid bone name')
        names.add(b['name']); p=b.get('parent')
        if type(p)!=int or not -1<=p<len(bones) or p==i or not quat(b.get('rest')) or not vector(b.get('position'),3) or not vector(b.get('scale'),3): raise ValueError('Invalid bone transform')
        if 'basis' in b:
            basis=b['basis']
            if p!=-1 or not isinstance(basis,dict) or not vector(basis.get('p'),3) or not quat(basis.get('q')) or not vector(basis.get('s'),3): raise ValueError('Invalid skeleton basis')
    for i in range(len(bones)):
        visited=set(); j=i
        while j!=-1:
            if j in visited: raise ValueError('Cyclic skeleton')
            visited.add(j); j=bones[j]['parent']
    last=-1
    for f in frames:
        if not isinstance(f,dict): raise ValueError('Invalid frame')
        t=f.get('t'); q=f.get('q'); face=f.get('face',{})
        if type(t) not in (int,float) or not last<t<=300.1 or t<0 or (last==-1 and t!=0): raise ValueError('Invalid timestamps')
        last=t
        if not isinstance(q,list) or len(q)!=len(bones)*4 or any(not quat(q[i:i+4]) for i in range(0,len(q),4)): raise ValueError('Invalid rotations')
        if 'root' in f:
            root=f['root']
            if not isinstance(root,dict) or not vector(root.get('p'),3,100) or not quat(root.get('q')): raise ValueError('Invalid stage root transform')
        if 'p' in f and not vector(f['p'],len(bones)*3): raise ValueError('Invalid joint translations')
        if not isinstance(face,dict) or len(face)>80 or any(not re.fullmatch(r'[A-Za-z0-9_]{1,80}',k) or type(v) not in (int,float) or not 0<=v<=1 for k,v in face.items()): raise ValueError('Invalid facial coefficients')
    if not isinstance(captions,list) or len(captions)>2000: raise ValueError('Invalid captions')
    prev=-1
    for c in captions:
        if not isinstance(c,dict) or type(c.get('t')) not in (int,float) or not 0<=c['t']<=last or c['t']<prev or not isinstance(c.get('text'),str) or len(c['text'])>1000: raise ValueError('Invalid caption')
        prev=c['t']
    return last

def install(app,db,error):
    from flask import request, jsonify, session
    with app.app_context():
        db().execute('''CREATE TABLE IF NOT EXISTS motion_recordings(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, duration REAL NOT NULL, frames INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)''');db().commit()
    def owner():
        if session.get('uid'): return 'user:'+str(session['uid'])
        return 'guest:'+session.setdefault('guest_motion',secrets.token_hex(24))
    def name_of(d):
        n=d.get('name')
        if not isinstance(n,str) or not 1<=len(n.strip())<=100: raise ValueError('Enter a name (1–100 characters)')
        return n.strip()
    @app.route('/api/recordings',methods=['GET','POST'])
    def recordings():
        who=owner()
        if request.method=='GET':
            rows=db().execute('SELECT id,name,duration,frames,created_at FROM motion_recordings WHERE owner=? ORDER BY id DESC',(who,))
            return jsonify(recordings=[dict(r) for r in rows])
        try:
            body=request.get_json(); name=name_of(body); data=body.get('data'); duration=validate(data)
            encoded=json.dumps(data,separators=(',',':'),allow_nan=False)
        except (ValueError,TypeError,AttributeError,OverflowError) as e: return error(str(e))
        count,size=db().execute('SELECT COUNT(*),COALESCE(SUM(length(data)),0) FROM motion_recordings WHERE owner=?',(who,)).fetchone()
        if count>=100 or size+len(encoded)>150*1024*1024: return error('Recording storage quota reached',413)
        cur=db().execute('INSERT INTO motion_recordings(owner,name,duration,frames,data) VALUES(?,?,?,?,?)',(who,name,duration,len(data['frames']),encoded));db().commit()
        return jsonify(id=cur.lastrowid),201
    @app.route('/api/recordings/<int:rid>',methods=['GET','PUT','DELETE'])
    def recording(rid):
        who=owner(); row=db().execute('SELECT * FROM motion_recordings WHERE id=? AND owner=?',(rid,who)).fetchone()
        if not row:return error('Recording not found',404)
        if request.method=='GET':return jsonify(id=rid,name=row['name'],data=json.loads(row['data']))
        if request.method=='PUT':
            try: n=name_of(request.get_json())
            except (ValueError,AttributeError) as e:return error(str(e))
            db().execute('UPDATE motion_recordings SET name=? WHERE id=? AND owner=?',(n,rid,who))
        else:db().execute('DELETE FROM motion_recordings WHERE id=? AND owner=?',(rid,who))
        db().commit();return jsonify(ok=True)
