"""Whole-cut compositor. Native RGB processing is continuous across source cuts."""
from pathlib import Path
import subprocess
import shutil

import creative
import media
from procedural import pipeline

SOURCE = Path(__file__).with_name("continuum_core.txt")


def compile_core(folder):
    cxx = shutil.which("c++") or shutil.which("clang++") or shutil.which("g++")
    if not cxx:
        raise media.MediaError("Continuous composition needs the existing C++17 compiler.")
    binary = folder / "continuum-core"
    try:
        subprocess.run([cxx, "-std=c++17", "-O3", "-x", "c++", str(SOURCE), "-o", str(binary)],
                       check=True, capture_output=True, timeout=90)
    except (OSError, subprocess.SubprocessError) as exc:
        raise media.MediaError("Could not compile the continuous compositor.") from exc
    return binary


def render_args(binary, dimensions, count, style, inputs):
    return [binary, *dimensions, count, style["preset"], style["strength"], style["memory"],
            style["motion"], style["fidelity"], style["reactivity"], style["seed"], inputs]


def render(index, music, tmp, dimensions, count, style, phase, captions=False, shot_counts=()):
    progress = phase or (lambda _: None)
    progress("Continuum · analysing soundtrack frequencies")
    features = creative.analyse(music, count)
    inputs = tmp / "continuum-features.txt"
    cuts=set()
    cursor=0
    for length in shot_counts:
        if cursor: cuts.add(cursor)
        cursor += length
    with inputs.open("w", encoding="ascii") as out:
        for n in range(count):
            out.write(" ".join(f"{features[key][n]:.5f}" for key in ("level","bass","mid","top","accent")) + f" {int(n in cuts)}\n")
    progress("Continuum · preparing one continuous frame stream")
    binary = compile_core(tmp)
    base = ["ffmpeg","-nostdin","-y","-hide_banner","-loglevel","error","-filter_threads","2","-threads","2"]
    w,h = dimensions
    decode = [*base,"-f","concat","-safe","1","-i",index,"-map","0:v:0","-an","-vf","format=rgb24",
              "-frames:v",count,"-c:v","rawvideo","-threads:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"]
    vf = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
    if captions:
        vf += ",ass=filename=continuum.ass"
    dest = tmp / "continuum.mp4"
    codec = media.CODEC.copy()
    codec[codec.index("-crf")+1] = "16"
    encode = [*base,"-f","rawvideo","-pixel_format","rgb24","-video_size",f"{w}x{h}","-framerate","24",
              "-i","pipe:0","-map","0:v:0","-an","-vf",vf,*codec,"-frames:v",count,
              "-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709","-color_range","tv",
              "-video_track_timescale","24000","-movflags","+faststart+write_colr",dest]
    progress("Continuum · compositing 0%")
    pipeline(decode,render_args(binary,dimensions,count,style,inputs),encode,tmp,count,progress,label="Continuum")
    progress("Continuum · compositing 100%")
    return dest
