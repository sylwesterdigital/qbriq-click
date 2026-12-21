"""Local Whisper CLI adapter; no remote transcription or retained audio."""
import sys, os, shutil, subprocess, tempfile, threading, base64, wave, io
from pathlib import Path
from flask import request, jsonify

LOCK = threading.BoundedSemaphore(1)
LANGS = {'en','pl','de','fr','es'}

def executable():
    configured=os.environ.get('PERSONAS_WHISPER_BIN')
    path=os.environ.get('PATH','')+os.pathsep+os.pathsep.join([str(Path(sys.executable).parent),'/opt/homebrew/bin','/usr/local/bin',str(Path.home()/'.local/bin')])
    return shutil.which(configured or 'whisper',path=path)

def decode_audio(value):
    if not isinstance(value,str) or len(value)>350000: raise ValueError('Audio chunk too large or missing')
    raw=base64.b64decode(value,validate=True)
    with wave.open(io.BytesIO(raw),'rb') as w:
        if (w.getnchannels(),w.getsampwidth(),w.getframerate())!=(1,2,16000) or not 0<w.getnframes()<=16000*8: raise ValueError('Expected mono PCM 16 kHz, maximum 8 seconds')
        if len(w.readframes(w.getnframes()))!=w.getnframes()*2: raise ValueError('Truncated audio')
    return raw

def install(app,error):
    @app.get('/api/speech/status')
    def speech_status():
        cli=executable();return jsonify(available=bool(cli),engine='OpenAI Whisper CLI',model=os.environ.get('PERSONAS_WHISPER_MODEL','base'),message='Local Whisper found' if cli else 'Speech runtime unavailable. The managed deployment must provision Whisper.')
    @app.post('/api/speech/transcribe')
    def transcribe():
        data=request.get_json(silent=True)
        if not isinstance(data,dict) or not isinstance(data.get('language'),str) or data.get('language') not in LANGS:return error('Unsupported language')
        try: raw=decode_audio(data.get('audio'))
        except (ValueError, EOFError, wave.Error, TypeError): return error('Invalid PCM audio chunk')
        cli=executable()
        if not cli:return error('Local Whisper CLI not found. Check Speech settings.',503)
        if not LOCK.acquire(blocking=False):return error('Local Whisper is busy; retry next chunk.',429)
        try:
            with tempfile.TemporaryDirectory(prefix='personas-speech-') as d:
                wav=Path(d)/'chunk.wav';wav.write_bytes(raw)
                cmd=[cli,str(wav),'--model',os.environ.get('PERSONAS_WHISPER_MODEL','base'),'--language',data['language'],'--task','transcribe','--output_dir',d,'--output_format','txt','--fp16','False','--verbose','False']
                env=dict(os.environ);env['PATH']=env.get('PATH','')+':/opt/homebrew/bin:/usr/local/bin'
                app.logger.info('[speech] Local Whisper chunk started (%s bytes)',len(raw))
                result=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=180,env=env)
                if result.returncode:
                    app.logger.error('[speech] Whisper exit %s: %s',result.returncode,result.stderr.decode(errors='replace')[-2000:]);return error('Whisper failed. Check Flask server log for details.',502)
                text=(Path(d)/'chunk.txt').read_text().strip();app.logger.info('[speech] Local Whisper completed (%s characters)',len(text));return jsonify(text=text)
        except subprocess.TimeoutExpired:return error('Whisper timed out (180 seconds). Check model installation and server log.',504)
        except OSError:
            app.logger.exception('[speech] Whisper execution failed');return error('Whisper execution failed; check server log.',502)
        finally:LOCK.release()
