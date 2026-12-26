"""Native Metal compute renderer; no installation or network access."""
import functools
import platform
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SHADERS = ('fluid','swirl','waves','fractal','tunnel','kaleidoscope','plasma','vortex','fire','cycle','source')

GEOMETRIES = ("off", "points", "voxels", "mesh", "columns", "spheres", "ribbons")
DEPTHS = ("luminance", "red", "green", "blue", "noise", "audio")

PALETTES = ("procedural", "nearest", "gradient", "mono")

POST_KEYS = ('post0', 'post1', 'post2', 'post3', 'post4', 'post5', 'post6', 'post7', 'post8', 'post9', 'post10', 'post11', 'post12', 'post13')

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
        result = subprocess.run([str(binary),str(ROOT/'metal_shader.txt'),'8','8','1','2','1','1','1','1','0','0',str(features),'0','0','12','0', *map(str, extra({})), *(["0"]*14), "0", "8", "1"],input=bytes(192),capture_output=True,check=True,timeout=30)
        if len(result.stdout)!=192 or not any(result.stdout):
            raise ValueError('Invalid Metal probe')
        return folder,binary
    except (OSError, subprocess.SubprocessError, ValueError):
        folder.cleanup()
        return None

def available():
    return executable() is not None

def extra(s):
    defaults = {'htSize': 100, 'htAngle': 0, 'htRotation': 0, 'htContrast': 100, 'htThreshold': 0, 'htSoftness': 100, 'htMotion': 0, 'htAudio': 45, 'htOpacity': 100, 'htExposure': 0, 'htSaturation': 100, 'htHue': 0, 'htLow': 0, 'htHigh': 100, 'htPixel': 1, 'htSharp': 0, 'htInk': 'source', 'htBlend': 'normal', 'htInvert': 'no', 'htForeground': '#000000', 'htBackground': '#ffffff'}
    v = dict(defaults, **s)
    return [v['htSize'],v['htAngle'],v['htRotation'],v['htContrast'],v['htThreshold'],v['htSoftness'],v['htMotion'],v['htAudio'],v['htOpacity'],v['htExposure'],v['htSaturation'],v['htHue'],v['htLow'],v['htHigh'],v['htPixel'],v['htSharp'],('source', 'custom', 'mono').index(v['htInk']),('normal', 'multiply', 'screen').index(v['htBlend']),('no', 'yes').index(v['htInvert']), *[int(v[k][i:i+2],16)/255 for k in ('htForeground','htBackground') for i in (1,3,5)],v.get("distortionStrength",100), GEOMETRIES.index(v.get("geometry","off")), DEPTHS.index(v.get("geoDepthSource","luminance")), *[v.get(k,d) for k,d in (("geoGrid",64),("geoDepth",100),("geoSize",80),("geoX",25),("geoY",-25),("geoZ",0),("geoOrbit",15),("geoZoom",100),("geoAudio",50))], int(v.get("geoInvert","no")=="yes"), *[int(v.get("background","#101115")[i:i+2],16)/255 for i in (1,3,5)]]

def post_enabled(style):
    return bool(style and any(style.get(k, 0) for k in POST_KEYS))


def export_command(style, w, h, count, features):
    settings = dict(shader="source", mode="distort", speed=100, scale=100,
                    turbulence=100, opacity=100, sensitivity=0, reaction="bands",
                    halftone="off", halftonePitch=12, halftoneGrid="straight")
    settings.update({k: style.get(k, 0) for k in POST_KEYS})
    return command(settings, w, h, count, features)


def command(s,w,h,count,features):
    result=executable()
    if result is None:
        raise RuntimeError('Metal renderer unavailable on this host.')
    reaction=('bands','volume','bass','mid','top','accent').index(s['reaction'])
    return list(map(str, [result[1],ROOT/'metal_shader.txt',w,h,count,SHADERS.index(s['shader']),s['speed']/100,s['scale']/100,s['turbulence']/100,1 if s['mode'] in ('generate','distort') else s['opacity']/100,s['sensitivity']/100,reaction,features,int(s['mode']=='distort'),HALFTONES.index(s['halftone']),s['halftonePitch'],int(s['halftoneGrid']=='offset'),*extra(s), *[s.get(k,0) for k in POST_KEYS], PALETTES.index(s.get("paletteMode","procedural")) if s["mode"]!="generate" else 0, s.get("paletteSize",8), int(s.get("paletteLock","yes")=="yes")]))
