"""Assembles demo_video/Evidently_Live_Workflow_2Min.mp4 (1920x1080, 30fps, H.264 + AAC, <= 120.0s):
- Full-frame crisp cards for Problem (b01), What Evidently Does (b02), 100-Scenario Matrix & Photo QA (b06),
  Measured Improvements (b07, NO ROC curve!), and Live Stage Outro (b08)
- Dynamic SPLIT-SCREEN real screen recordings on the LEFT (15 fast, frequent cuts cropped clean of browser tabs & taskbar!)
  paired with the live active Pipeline Graph on the RIGHT for Workflow Steps 1, 2, 3 (b03, b04, b05)
- Smooth animated floating Tool Pop-up pills, crisp crossfades, ducked background music, and SRT subtitles."""
import json
import subprocess
import sys
from pathlib import Path

DEMO = Path(__file__).resolve().parent
RAW_DIR = DEMO / "raw_assets"
FRAMES_DIR = DEMO / "v2_frames"
AUDIO_DIR = DEMO / "v2_audio"
CLIPS_DIR = DEMO / "v2_clips"
CUTS_DIR = DEMO / "v2_cuts"
CLIPS_DIR.mkdir(parents=True, exist_ok=True)
CUTS_DIR.mkdir(parents=True, exist_ok=True)

STORY = json.loads((DEMO / "storyboard_v2.json").read_text(encoding="utf-8"))
OUT_MP4 = DEMO / "Evidently_Live_Workflow_2Min.mp4"
OUT_SRT = DEMO / "Evidently_Live_Workflow_2Min.srt"

V1 = RAW_DIR / "2026-11-29 12-51-05.mp4"
V2 = RAW_DIR / "2026-11-29 12-54-36.mp4"
V3 = RAW_DIR / "2026-11-29 12-56-20.mp4"

FPS = 30
XFADE = 0.28
PAD_END = 0.22

# Fast, frequent real-footage cuts for each split-screen workflow beat:
# Each tuple: (src_video, start_s, end_s, mode ['phone'|'desktop'], weight)
WORKFLOW_CUTS = {
    "b03_capture": [
        (V1, 7.2, 16.5, "phone", 1.0),    # Recording 5s voice anchor brief
        (V1, 34.0, 46.5, "phone", 1.1),   # Live Gradium STT streaming
        (V1, 60.0, 73.5, "phone", 1.1),   # Live speaker annotation switching
        (V1, 90.0, 102.5, "phone", 1.0),  # Hands-free walkthrough turns
    ],
    "b04_media": [
        (V2, 3.0, 7.2, "phone", 0.9),     # Attached site photo on phone
        (V2, 12.0, 18.2, "phone", 1.1),   # Appraisal saved + Sent to Desktop + Acoustic match
        (V3, 4.2, 7.6, "desktop", 0.95),  # Opening synced appraisal on Desktop
        (V3, 31.8, 35.4, "desktop", 1.05),# Auto-routed Photos gallery with QA Pass
    ],
    "b05_desktop": [
        (V3, 8.0, 11.8, "desktop", 0.9),  # Auto-filled Basic Info + verbatim quote
        (V3, 13.0, 19.2, "desktop", 1.0), # Roof planning + attached drone photo & Visual Inference
        (V3, 25.0, 29.2, "desktop", 0.85),# Full speaker-annotated transcript
        (V3, 36.0, 42.5, "desktop", 1.25),# Speech-vs-Photo conflict -> 1-click Use photo -> resolved!
        (V3, 46.5, 57.5, "desktop", 1.25),# Meter cabinet + filling missing meter -> Synced across 3 blocks!
        (V3, 59.0, 65.5, "desktop", 1.1), # On-device signature modal -> Sign & lock segment!
        (V3, 72.0, 76.5, "desktop", 0.85),# Exported 93% Checklist Overview
    ],
}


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


def build_split_workflow_clip(beat: dict, pad_end: float):
    bid = beat["id"]
    bg_img = FRAMES_DIR / f"{bid}.png"
    popup = FRAMES_DIR / f"{bid}_popup.png"
    wav = AUDIO_DIR / f"{bid}.wav"
    clip_out = CLIPS_DIR / f"{bid}.mp4"

    audio_dur = probe_duration(wav)
    clip_dur = round(audio_dur + pad_end, 2)

    cuts = WORKFLOW_CUTS[bid]
    total_w = sum(c[4] for c in cuts)

    # Render each fast cut cropped cleanly onto the 1292x892 left viewport
    cut_files = []
    remaining = clip_dur
    for j, (src_vid, s_start, s_end, mode, weight) in enumerate(cuts):
        if j == len(cuts) - 1:
            target_d = max(1.0, round(remaining, 2))
        else:
            target_d = round(clip_dur * (weight / total_w), 2)
            remaining -= target_d

        src_span = max(0.5, s_end - s_start)
        speed = src_span / target_d  # >1 speeds up gently to fit crisp cut; <1 slows slightly
        pts_factor = 1.0 / speed

        cut_out = CUTS_DIR / f"{bid}_cut{j}.mp4"
        if mode == "phone":
            # Crop pure phone bezel (512x878 at 700,148), scale to 494x848, frame with dark bezel, center on 1292x892 stage
            vf = (
                f"setpts={pts_factor:.5f}*PTS,"
                f"crop=512:878:700:148,"
                f"scale=494:848:flags=lanczos,"
                f"pad=512:866:9:9:color=#0F172A,"
                f"pad=1292:892:(1292-512)/2:(892-866)/2:color=#D6E6FC,"
                f"fps={FPS},format=yuv420p"
            )
        else:
            # Crop pure Evidently desktop app (1920x902 at 0,128 -> zero Chrome tabs & zero taskbar!)
            # Scale width to 1292 -> height 606, center vertically inside 1292x892 stage
            vf = (
                f"setpts={pts_factor:.5f}*PTS,"
                f"crop=1920:902:0:128,"
                f"scale=1292:606:flags=lanczos,"
                f"pad=1292:892:0:(892-606)/2:color=#0B1F6A,"
                f"fps={FPS},format=yuv420p"
            )

        run([
            "ffmpeg", "-y",
            "-ss", f"{s_start:.2f}", "-to", f"{s_end:.2f}",
            "-i", str(src_vid),
            "-an",
            "-vf", vf,
            "-t", f"{target_d:.2f}",
            "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
            str(cut_out),
        ])
        cut_files.append(cut_out)

    # Concatenate all fast cuts for the left stage into one continuous stream
    concat_list = CUTS_DIR / f"{bid}_list.txt"
    concat_list.write_text(
        "\n".join(f"file '{p.resolve().as_posix()}'" for p in cut_files),
        encoding="utf-8",
    )
    left_stream = CUTS_DIR / f"{bid}_left.mp4"
    run([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list),
        "-c", "copy", str(left_stream),
    ])

    # Composite left live video onto the split-screen pipeline template at (34, 146) + animated Tool Pop-up!
    af = f"aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur={pad_end},atrim=0:{clip_dur}"
    pop_in = 0.85
    pop_out = max(pop_in + 1.0, clip_dur - 0.70)
    fc = (
        f"[0:v]format=rgba[tpl];"
        f"[1:v]format=rgba[vid];"
        f"[tpl][vid]overlay=x=34:y=146:shortest=1[stage];"
        f"[3:v]format=rgba,fade=t=in:st={pop_in:.2f}:d=0.35:alpha=1,"
        f"fade=t=out:st={pop_out:.2f}:d=0.35:alpha=1[pop];"
        f"[stage][pop]overlay=x=0:y='if(lt(t,{pop_in:.2f}),24,if(lt(t,{pop_in+0.35:.2f}),24*(1-(t-{pop_in:.2f})/0.35),0))':shortest=1,format=yuv420p[vout]"
    )

    run([
        "ffmpeg", "-y",
        "-loop", "1", "-i", str(bg_img),
        "-i", str(left_stream),
        "-i", str(wav),
        "-loop", "1", "-i", str(popup),
        "-filter_complex", fc,
        "-map", "[vout]",
        "-map", "2:a",
        "-af", af,
        "-t", f"{clip_dur:.2f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        str(clip_out),
    ])
    print(f"[split-clip] {clip_out.name} ({clip_dur:.2f}s, {len(cuts)} live cuts)")
    return clip_out, clip_dur, audio_dur


def build_static_motion_clip(idx: int, beat: dict, pad_end: float):
    bid = beat["id"]
    img = FRAMES_DIR / f"{bid}.png"
    popup = FRAMES_DIR / f"{bid}_popup.png"
    wav = AUDIO_DIR / f"{bid}.wav"
    clip_out = CLIPS_DIR / f"{bid}.mp4"

    audio_dur = probe_duration(wav)
    clip_dur = round(audio_dur + pad_end, 2)
    frames = int(round(clip_dur * FPS))

    if idx % 2 == 0:
        zp = f"zoompan=z='1+0.022*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS}"
    else:
        zp = f"zoompan=z='1.022-0.022*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS}"

    af = f"aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur={pad_end},atrim=0:{clip_dur}"
    pop_in = 0.85
    pop_out = max(pop_in + 1.0, clip_dur - 0.65)
    fc = (
        f"[0:v]scale=2048:1152:flags=lanczos,{zp},format=rgba[bg];"
        f"[2:v]format=rgba,fade=t=in:st={pop_in:.2f}:d=0.35:alpha=1,"
        f"fade=t=out:st={pop_out:.2f}:d=0.35:alpha=1[pop];"
        f"[bg][pop]overlay=x=0:y='if(lt(t,{pop_in:.2f}),24,if(lt(t,{pop_in+0.35:.2f}),24*(1-(t-{pop_in:.2f})/0.35),0))':shortest=1,format=yuv420p[vout]"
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
        "-t", f"{clip_dur:.2f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        str(clip_out),
    ])
    print(f"[card-clip]  {clip_out.name} ({clip_dur:.2f}s, speech={audio_dur:.2f}s)")
    return clip_out, clip_dur, audio_dur


def main():
    beats = STORY["beats"]
    raw_durs = [probe_duration(AUDIO_DIR / f"{b['id']}.wav") for b in beats]
    n = len(beats)
    pad_end = PAD_END
    est_total = sum(raw_durs) + n * pad_end - (n - 1) * XFADE
    if est_total > 119.0:
        pad_end = max(0.05, round((118.5 - sum(raw_durs) + (n - 1) * XFADE) / n, 2))
        print(f"[timing] Adjusted pad_end={pad_end}s to keep total <= 119.0s")

    clips, durations, speech_durs = [], [], []
    for idx, b in enumerate(beats):
        if b["id"] in WORKFLOW_CUTS:
            c, d, sd = build_split_workflow_clip(b, pad_end)
        else:
            c, d, sd = build_static_motion_clip(idx, b, pad_end)
        clips.append(c)
        durations.append(d)
        speech_durs.append(sd)

    # Synchronized SRT
    srt_lines = []
    t_cursor = 0.0
    for idx, (b, d, sd) in enumerate(zip(beats, durations, speech_durs), start=1):
        srt_lines.append(f"{idx}\n{fmt_srt_time(t_cursor + 0.05)} --> {fmt_srt_time(t_cursor + sd)}\n{b['narration']}\n")
        t_cursor += d - XFADE
    OUT_SRT.write_text("\n".join(srt_lines), encoding="utf-8")

    # Crossfade chain + subtle ducked music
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

    v_filters, a_filters = [], []
    offset = 0.0
    prev_v, prev_a = "0:v", "0:a"
    for i in range(1, n):
        offset += durations[i - 1] - XFADE
        v_filters.append(f"[{prev_v}][{i}:v]xfade=transition=fade:duration={XFADE}:offset={offset:.3f}[v{i}]")
        a_filters.append(f"[{prev_a}][{i}:a]acrossfade=d={XFADE}:c1=tri:c2=tri[a{i}]")
        prev_v, prev_a = f"v{i}", f"a{i}"

    total_dur = sum(durations) - XFADE * (n - 1)
    v_filters.append(f"[{prev_v}]fade=t=in:st=0:d=0.35,fade=t=out:st={max(0, total_dur-0.65):.3f}:d=0.65,format=yuv420p[vfinal]")

    if bg_music:
        a_filters.append(
            f"[{n}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{total_dur:.3f},"
            f"afade=t=in:st=0:d=1.0,afade=t=out:st={max(0, total_dur-1.8):.3f}:d=1.8,volume=0.070[bg]"
        )
        a_filters.append(f"[{prev_a}]loudnorm=I=-16:TP=-1.5:LRA=11[voice]")
        a_filters.append("[voice][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[afinal]")
    else:
        a_filters.append(f"[{prev_a}]loudnorm=I=-16:TP=-1.5:LRA=11[afinal]")

    run([
        "ffmpeg", "-y",
        *inputs,
        "-filter_complex", ";".join(v_filters + a_filters),
        "-map", "[vfinal]", "-map", "[afinal]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        str(OUT_MP4),
    ])

    final_dur = probe_duration(OUT_MP4)
    size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
    print(f"\nDONE! {OUT_MP4} | duration={final_dur:.2f}s ({int(final_dur//60)}m {final_dur%60:04.1f}s) | size={size_mb:.2f} MB")
    if final_dur > 120.0:
        print("ERROR: Exceeded 120s limit!")
        sys.exit(1)


if __name__ == "__main__":
    main()
