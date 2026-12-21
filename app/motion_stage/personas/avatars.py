"""Private library of original, self-contained avatar files (SQLite-backed)."""
import json
import secrets
import struct
from pathlib import PurePath, PurePosixPath
import unicodedata
import zipfile

MAX_AVATAR = 80 * 1024 * 1024
MAX_LIBRARY = 500 * 1024 * 1024
MAX_TEXTURES = 80 * 1024 * 1024
MAX_IMAGE = 32 * 1024 * 1024
IMAGE_TYPES = {'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.bmp':'image/bmp'}


def validate_texture(path, data):
    path = unicodedata.normalize('NFC', path.replace('\\','/'))
    parts = path.split('/')
    if not path or len(path)>1024 or any(not p or p in ('.','..') or ':' in p or any(ord(c)<32 for c in p) for p in parts):
        raise ValueError('Invalid texture path.')
    ext = PurePosixPath(path).suffix.lower()
    valid = {'.jpg': data.startswith(b'\xff\xd8\xff'), '.jpeg': data.startswith(b'\xff\xd8\xff'), '.png': data.startswith(b'\x89PNG\r\n\x1a\n'), '.webp': data.startswith(b'RIFF') and data[8:12]==b'WEBP', '.gif': data.startswith((b'GIF87a',b'GIF89a')), '.bmp': data.startswith(b'BM')}
    if not data or len(data)>MAX_IMAGE or not valid.get(ext,False):
        raise ValueError('Invalid or oversized image: '+path)
    return path, IMAGE_TYPES[ext]



def validate_avatar(filename, data):
    ext = PurePath(filename).suffix.lower()
    if not data or len(data) > MAX_AVATAR:
        raise ValueError('Avatar must be between 1 byte and 80 MiB.')
    if ext == '.glb':
        if len(data) < 20:
            raise ValueError('Invalid GLB header.')
        magic, version, length, size, chunk = struct.unpack_from('<4s4I', data)
        if magic != b'glTF' or version != 2 or length != len(data) or chunk != 0x4e4f534a or size > len(data)-20 or size % 4:
            raise ValueError('Invalid glTF 2.0 binary header.')
        try:
            doc = json.loads(data[20:20+size])
            if not isinstance(doc, dict) or doc.get('asset', {}).get('version') != '2.0':
                raise ValueError('Invalid glTF asset.')
            for item in doc.get('buffers', []) + doc.get('images', []):
                if 'uri' in item and not str(item['uri']).startswith('data:'):
                    raise ValueError('Use a self-contained GLB with embedded resources.')
        except (TypeError, AttributeError, UnicodeError, RecursionError) as e:
            raise ValueError('Invalid GLB metadata.') from e
    elif ext == '.fbx':
        if not (data.startswith(b'Kaydara FBX Binary  \x00\x1a\x00') or b'FBXHeaderExtension:' in data[:65536]):
            raise ValueError('Invalid FBX header.')
    else:
        raise ValueError('Choose a GLB or FBX file.')
    return ext[1:]


def install(app, db, error):
    from flask import request, jsonify, session, send_file
    from io import BytesIO
    with app.app_context():
        db().execute('''CREATE TABLE IF NOT EXISTS avatar_library(id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, name TEXT NOT NULL, filename TEXT NOT NULL, format TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)''')
        db().execute('CREATE INDEX IF NOT EXISTS avatar_owner ON avatar_library(owner)')
        db().execute('''CREATE TABLE IF NOT EXISTS avatar_textures(id INTEGER PRIMARY KEY AUTOINCREMENT, avatar_id INTEGER NOT NULL REFERENCES avatar_library(id) ON DELETE CASCADE, path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, UNIQUE(avatar_id,path))''')
        db().execute('CREATE INDEX IF NOT EXISTS avatar_texture_parent ON avatar_textures(avatar_id)')
        db().commit()

    def owner():
        return 'user:'+str(session['uid']) if session.get('uid') else 'guest:'+session.setdefault('guest_motion', secrets.token_hex(24))

    def name_of(n):
        if not isinstance(n, str) or not 1 <= len(n.strip()) <= 100:
            raise ValueError('Enter an avatar name (1–100 characters).')
        return n.strip()

    @app.route('/api/avatars', methods=['GET','POST'])
    def avatars():
        who = owner()
        conn = db()
        if request.method == 'GET':
            rows = conn.execute('SELECT id,name,filename,format,size,created_at,(SELECT COUNT(*) FROM avatar_textures WHERE avatar_id=avatar_library.id) AS texture_count FROM avatar_library WHERE owner=? ORDER BY name COLLATE NOCASE,id', (who,))
            return jsonify(avatars=[dict(r) for r in rows])
        f = request.files.get('file')
        if not f:
            return error('Missing avatar file.')
        filename = (f.filename or '').replace('\\','/').rsplit('/',1)[-1]
        if not filename or len(filename)>255 or any(ord(c)<32 for c in filename):
            return error('Invalid filename.')
        try:
            name = name_of(request.form.get('name'))
            data = f.stream.read(MAX_AVATAR+1)
            fmt = validate_avatar(filename,data)
            uploaded = request.files.getlist('textures')
            if len(uploaded)>64 or (uploaded and fmt!='fbx'):
                raise ValueError('Supply at most 64 external textures, for FBX only.')
            textures=[]; seen=set(); texture_size=0
            for t in uploaded:
                image=t.stream.read(MAX_IMAGE+1)
                path,mime=validate_texture(t.filename or '',image)
                if path.casefold() in seen:
                    raise ValueError('Duplicate texture path: '+path)
                seen.add(path.casefold());texture_size+=len(image)
                if texture_size>MAX_TEXTURES: raise ValueError('External textures exceed 80 MiB.')
                textures.append((path,mime,len(image),image))
        except ValueError as e:
            return error(str(e))
        conn.execute('BEGIN IMMEDIATE')
        count, total = conn.execute('SELECT COUNT(*),COALESCE(SUM(size),0) FROM avatar_library WHERE owner=?',(who,)).fetchone()
        if count>=50 or total+len(data)+texture_size>MAX_LIBRARY:
            conn.rollback()
            return error('Avatar library quota reached (50 files / 500 MiB).',413)
        cur = conn.execute('INSERT INTO avatar_library(owner,name,filename,format,size,data) VALUES(?,?,?,?,?,?)',(who,name,filename,fmt,len(data)+texture_size,data))
        conn.executemany('INSERT INTO avatar_textures(avatar_id,path,mime,size,data) VALUES(?,?,?,?,?)', [(cur.lastrowid,*t) for t in textures])
        conn.commit()
        app.logger.info('Avatar saved: id=%s format=%s size=%s',cur.lastrowid,fmt,len(data))
        return jsonify(id=cur.lastrowid),201

    @app.route('/api/avatars/<int:aid>',methods=['PUT','DELETE'])
    def avatar(aid):
        who = owner(); conn = db()
        if not conn.execute('SELECT 1 FROM avatar_library WHERE id=? AND owner=?',(aid,who)).fetchone():
            return error('Avatar not found.',404)
        if request.method == 'PUT':
            try: name = name_of((request.get_json() or {}).get('name'))
            except (ValueError,AttributeError) as e: return error(str(e))
            conn.execute('UPDATE avatar_library SET name=? WHERE id=? AND owner=?',(name,aid,who))
        else:
            conn.execute('DELETE FROM avatar_library WHERE id=? AND owner=?',(aid,who))
        conn.commit();return jsonify(ok=True)

    @app.get('/api/avatars/<int:aid>/file')
    def avatar_file(aid):
        row = db().execute('SELECT filename,data FROM avatar_library WHERE id=? AND owner=?',(aid,owner())).fetchone()
        if not row: return error('Avatar not found.',404)
        return send_file(BytesIO(row['data']),mimetype='application/octet-stream',as_attachment=True,download_name=row['filename'],max_age=0)


    @app.get('/api/avatars/<int:aid>/textures')
    def avatar_textures(aid):
        conn=db()
        if not conn.execute('SELECT 1 FROM avatar_library WHERE id=? AND owner=?',(aid,owner())).fetchone():
            return error('Avatar not found.',404)
        rows=conn.execute('SELECT id,path,size FROM avatar_textures WHERE avatar_id=? ORDER BY id',(aid,))
        return jsonify(textures=[dict(r) for r in rows])

    @app.get('/api/avatars/<int:aid>/textures/<int:tid>')
    def avatar_texture(aid,tid):
        row=db().execute('SELECT t.path,t.mime,t.data FROM avatar_textures t JOIN avatar_library a ON a.id=t.avatar_id WHERE a.id=? AND t.id=? AND a.owner=?',(aid,tid,owner())).fetchone()
        if not row: return error('Texture not found.',404)
        return send_file(BytesIO(row['data']),mimetype=row['mime'],as_attachment=True,download_name=PurePosixPath(row['path']).name,max_age=0)

    @app.get('/api/avatars/<int:aid>/bundle')
    def avatar_bundle(aid):
        conn=db();row=conn.execute('SELECT filename,data FROM avatar_library WHERE id=? AND owner=?',(aid,owner())).fetchone()
        if not row: return error('Avatar not found.',404)
        images=conn.execute('SELECT path,data FROM avatar_textures WHERE avatar_id=? ORDER BY id',(aid,)).fetchall()
        if not images: return send_file(BytesIO(row['data']),mimetype='application/octet-stream',as_attachment=True,download_name=row['filename'],max_age=0)
        output=BytesIO()
        with zipfile.ZipFile(output,'w',zipfile.ZIP_STORED) as z:
            z.writestr(row['filename'],row['data'])
            for image in images: z.writestr(image['path'],image['data'])
        output.seek(0)
        return send_file(output,mimetype='application/zip',as_attachment=True,download_name=PurePath(row['filename']).stem+'-assets.zip',max_age=0)
