"""Native Metal compute renderer; no installation or network access."""
import functools
import platform
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SHADERS = ('fluid','swirl','waves','fractal','tunnel','kaleidoscope','plasma','vortex','fire','cycle')

HALFTONES = ("off", "dot", "square", "diamond", "triangle", "cross", "plus", "star", "glyph")

@functools.lru_cache(maxsize=1)
def executable():
    if platform.system() != 'Darwin' or not shutil.which('clang'):
        return None
    folder = tempfile.TemporaryDirectory(prefix='qbriq-metal-')
    binary = Path(folder.name) / 'renderer'
    try:
        subprocess.run(['clang','-O2','-fobjc-arc','-x','objective-c',str(ROOT/'metal_runner.txt'),'-framework','Foundation','-framework','Metal','-o',str(binary)],check=True,capture_output=True,timeout=60)
        features = Path(folder.name)/'probe.txt'
        features.write_text('0 0 0 0 0\n')
        result = subprocess.run([str(binary),str(ROOT/'metal_shader.txt'),'8','8','1','2','1','1','1','1','0','0',str(features),'0','0','12','0'],input=bytes(192),capture_output=True,check=True,timeout=30)
        if len(result.stdout)!=192 or not any(result.stdout):
            raise ValueError('Invalid Metal probe')
        return folder,binary
    except (OSError, subprocess.SubprocessError, ValueError):
        folder.cleanup()
        return None

def available():
    return executable() is not None

def command(s,w,h,count,features):
    result=executable()
    if result is None:
        raise RuntimeError('Metal renderer unavailable on this host.')
    reaction=('bands','volume','bass','mid','top','accent').index(s['reaction'])
    return [result[1],ROOT/'metal_shader.txt',w,h,count,SHADERS.index(s['shader']),s['speed']/100,s['scale']/100,s['turbulence']/100,1 if s['mode']=='generate' else s['opacity']/100,s['sensitivity']/100,reaction,features,int(s['mode']=='distort'),HALFTONES.index(s['halftone']),s['halftonePitch'],int(s['halftoneGrid']=='offset')]
