"""Codec-native motion transfer using MPEG-4 VOP substitution, not camera motion."""
import mmap
from pathlib import Path

VOP = b'\x00\x00\x01\xb6'


def substitute(source, target, cuts, strength):
    """Replace selected intra pictures with the next predictive picture.

    Keep the first picture and the recovery keyframes. Preserve picture count.
    """
    with open(source, 'rb') as inp, mmap.mmap(inp.fileno(), 0, access=mmap.ACCESS_READ) as data:
        positions = []
        pos = data.find(VOP)
        while pos >= 0:
            positions.append(pos)
            pos = data.find(VOP, pos + 4)
        positions.append(len(data))
        changed = 0
        with open(target, 'wb') as out:
            out.write(data[:positions[0]])
            for i, (a, b) in enumerate(zip(positions, positions[1:])):
                if (i in cuts and i > 0 and i+2 < len(positions)
                        and data[a+4] >> 6 == 0 and data[b+4] >> 6 == 1):
                    # Repeat the predictive picture; do not carry the intra header.
                    out.write(data[b:positions[i+2]])
                    changed += 1
                else:
                    out.write(data[a:b])
        return len(positions)-1, changed


def render(index, folder, counts, style):
    import media
    folder = Path(folder)
    raw, edited, result = (folder / n for n in ('mosh.m4v','mosh-edited.m4v','mosh.mp4'))
    cuts, resets = set(), {0}
    offset = 0
    strength = style['strength']
    for count in counts:
        if strength > 0 and count >= 3:
            recovery = max(3, round(24 * strength / 50))
            first = 0 if offset else min(6, max(1, count // 4))
            for local in range(first, count - 1, recovery + 4):
                cuts.add(offset + local)
                if local + recovery < count:
                    resets.add(offset + local + recovery)
        offset += count
    resets -= cuts
    keys = ','.join(f'{i/24:.9f}' for i in sorted(cuts | resets))
    timeout = min(3600, max(240, offset/24*12))
    media.ff('-f','concat','-safe','1','-i',index,'-an','-c:v','mpeg4','-q:v','2',
             '-bf','0','-g','100000','-sc_threshold','1000000000','-force_key_frames',keys,
             '-f','m4v',raw,timeout=timeout)
    total, changed = substitute(raw,edited,cuts,style['strength'])
    if total != offset or (cuts and not changed):
        raise media.MediaError('DATAMOSH could not identify the expected predictive frames.')
    media.ff('-f','m4v','-i',edited,'-an','-vf','setpts=N/(24*TB)', '-r','24',
             *media.CODEC,'-crf','16','-frames:v',offset,result,timeout=timeout)
    import json
    info=json.loads(media.run(['ffprobe','-v','error','-count_frames','-select_streams','v:0',
                              '-show_entries','stream=nb_read_frames','-of','json',result],timeout))
    if int(info['streams'][0]['nb_read_frames']) != offset:
        raise media.MediaError('DATAMOSH frame count changed; export stopped to preserve audio sync.')
    return result
