"""Assembles demo_video/Evidently_2Min_Demo.mp4 (1920x1080, 30fps, H.264 + AAC, <= 120.0s)
from the 6 rendered 1080p frames, 6 transparent Tool Pop-up overlays (animated slide/fade-in),
6 Gemini 3.8 TTS WAV narrations, ducked Lyria 3.5 background music, smooth xfade crossfades,
gentle Ken Burns motion, and synchronized SRT captions."""
import json
import subprocess
import sys
from pathlib import Path

DEMO = Path(__file__).resolve().parent
FRAMES_DIR = DEMO / "frames_2min"
AUDIO_DIR = DEMO / "audio_2min"
CLIPS_DIR = DEMO / "clips_2min"
CLIPS_DIR.mkdir(parents=True, exist_ok=True)

STORY = json.loads((DEMO / "storyboard_2min.json").read_text(encoding="utf-8"))
OUT_MP4 = DEMO / "Evidently_2Min_Demo.mp4"
OUT_SRT = DEMO / "Evidently_2Min_Demo.srt"

FPS = 30
XFADE = 0.35
PAD_END = 0.28  # crisp beat after each narration, keeping total strictly <= 120s


def run(cmd):
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        print("COMMAND FAILED:", " ".join(str(x) for x in cmd))
        print(res.stderr[-2500:])
        sys.exit(res.returncode)
    return res.stdout


def probe_duration(path: Path) -> float:
    out = run([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]).strip()
    return float(out)


def fmt_srt_time(sec: float) -> str:
    ms = int(round(sec * 1000))
    h = ms // 3600000
    ms %= 3600000
    m = ms // 60000
    ms %= 60000
    s = ms // 1000
    ms %= 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_scene_clip(idx: int, scene: dict, pad_end: float):
    img = FRAMES_DIR / f"{scene['id']}.png"
    popup = FRAMES_DIR / f"{scene['id']}_popup.png"
    wav = AUDIO_DIR / f"{scene['id']}.wav"
    clip_out = CLIPS_DIR / f"{scene['id']}.mp4"

    audio_dur = probe_duration(wav)
    clip_dur = round(audio_dur + pad_end, 2)
    frames = int(round(clip_dur * FPS))

    # Subtle Ken Burns motion (slow 2.2% zoom alternating in/out)
    if idx % 2 == 0:
        zp = f"zoompan=z='1+0.022*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS}"
    else:
        zp = f"zoompan=z='1.022-0.022*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS}"

    af = f"aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur={pad_end},atrim=0:{clip_dur}"

    if popup.exists():
        # Animate Tool Pop-up pill sliding up & fading in at 1.1s, fading out 0.55s before scene end
        pop_in = 1.1
        pop_out = max(pop_in + 1.0, clip_dur - 0.85)
        fc = (
            f"[0:v]scale=2048:1152:flags=lanczos,{zp},format=rgba[bg];"
            f"[2:v]format=rgba,fade=t=in:st={pop_in:.2f}:d=0.40:alpha=1,"
            f"fade=t=out:st={pop_out:.2f}:d=0.40:alpha=1[pop];"
            f"[bg][pop]overlay=x=0:y='if(lt(t,{pop_in:.2f}),28,if(lt(t,{pop_in+0.40:.2f}),28*(1-(t-{pop_in:.2f})/0.40),0))':shortest=1,format=yuv420p[vout]"
        )
        run([
            "ffmpeg", "-y",
            "-loop", "1", "-i", str(img),
            "-i", str(wav),
            "-loop", "1", "-i", str(popup),
            "-filter_complex", fc,
            "-map", "[vout]",
            "-map", "1:a",
            "-af", af,
            "-t", str(clip_dur),
            "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            str(clip_out),
        ])
    else:
        vf = f"scale=2048:1152:flags=lanczos,{zp},format=yuv420p"
        run([
            "ffmpeg", "-y",
            "-loop", "1", "-i", str(img),
            "-i", str(wav),
            "-vf", vf,
            "-af", af,
            "-t", str(clip_dur),
            "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            str(clip_out),
        ])

    print(f"[clip] {clip_out.name} ({clip_dur:.2f}s, speech={audio_dur:.2f}s)")
    return clip_out, clip_dur, audio_dur


def main():
    # Pre-check total speech duration and auto-adjust pad_end so final video is GUARANTEED <= 119.0s
    raw_durs = [probe_duration(AUDIO_DIR / f"{sc['id']}.wav") for sc in STORY["scenes"]]
    n = len(raw_durs)
    est_total = sum(raw_durs) + n * PAD_END - (n - 1) * XFADE
    pad_end = PAD_END
    if est_total > 119.0:
        pad_end = max(0.08, round((118.8 - sum(raw_durs) + (n - 1) * XFADE) / n, 2))
        print(f"[timing] Tightened pad_end={pad_end}s to guarantee <= 119.0s")

    clips = []
    durations = []
    speech_durs = []
    for idx, sc in enumerate(STORY["scenes"]):
        c, d, sd = build_scene_clip(idx, sc, pad_end)
        clips.append(c)
        durations.append(d)
        speech_durs.append(sd)

    # Write synchronized SRT captions
    srt_lines = []
    t_cursor = 0.0
    for idx, (sc, d, sd) in enumerate(zip(STORY["scenes"], durations, speech_durs), start=1):
        start_t = t_cursor + 0.08
        end_t = t_cursor + sd
        srt_lines.append(f"{idx}\n{fmt_srt_time(start_t)} --> {fmt_srt_time(end_t)}\n{sc['caption']}\n")
        t_cursor += d - XFADE
    OUT_SRT.write_text("\n".join(srt_lines), encoding="utf-8")
    print(f"[srt] Wrote {OUT_SRT.name}")

    inputs = []
    for c in clips:
        inputs.extend(["-i", str(c)])

    bg_music = None
    for cand in (DEMO / "audio" / "bg_music.mp3", DEMO / "audio" / "bg_music.wav"):
        if cand.exists() and cand.stat().st_size > 20000:
            bg_music = cand
            break

    if bg_music:
        inputs.extend(["-stream_loop", "-1", "-i", str(bg_music)])

    v_filters = []
    a_filters = []
    offset = 0.0
    prev_v = "0:v"
    prev_a = "0:a"
    for i in range(1, n):
        offset += durations[i - 1] - XFADE
        out_v = f"v{i}"
        out_a = f"a{i}"
        v_filters.append(f"[{prev_v}][{i}:v]xfade=transition=fade:duration={XFADE}:offset={offset:.3f}[{out_v}]")
        a_filters.append(f"[{prev_a}][{i}:a]acrossfade=d={XFADE}:c1=tri:c2=tri[{out_a}]")
        prev_v = out_v
        prev_a = out_a

    total_dur = sum(durations) - XFADE * (n - 1)
    v_filters.append(f"[{prev_v}]fade=t=in:st=0:d=0.4,fade=t=out:st={max(0, total_dur-0.7):.3f}:d=0.7,format=yuv420p[vfinal]")

    if bg_music:
        m_idx = n
        a_filters.append(
            f"[{m_idx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{total_dur:.3f},"
            f"afade=t=in:st=0:d=1.2,afade=t=out:st={max(0, total_dur-2.0):.3f}:d=2.0,volume=0.075[bg]"
        )
        a_filters.append(f"[{prev_a}]loudnorm=I=-16:TP=-1.5:LRA=11[voice]")
        a_filters.append("[voice][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[afinal]")
    else:
        a_filters.append(f"[{prev_a}]loudnorm=I=-16:TP=-1.5:LRA=11[afinal]")

    filter_complex = ";".join(v_filters + a_filters)

    run([
        "ffmpeg", "-y",
        *inputs,
        "-filter_complex", filter_complex,
        "-map", "[vfinal]",
        "-map", "[afinal]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        str(OUT_MP4),
    ])

    final_dur = probe_duration(OUT_MP4)
    size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
    print(f"\nDONE! {OUT_MP4} | duration={final_dur:.2f}s ({int(final_dur//60)}m {final_dur%60:04.1f}s) | size={size_mb:.2f} MB")
    if final_dur > 120.0:
        print("ERROR: Video exceeded 120.0s!")
        sys.exit(1)


if __name__ == "__main__":
    main()
