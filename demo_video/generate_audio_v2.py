"""Generates crisp voiceover WAV clips for all 8 V2 demo beats via gemini-3.8-flash-tts.
Uses replicated presenter voice if demo_video/voice_clone/voice_profile.json exists,
otherwise uses 'Orus' (clear, grounded male presenter voice)."""
import base64
import json
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib import request, error

ROOT = Path(__file__).resolve().parent.parent
DEMO = Path(__file__).resolve().parent
AUDIO_DIR = DEMO / "v2_audio"
AUDIO_DIR.mkdir(parents=True, exist_ok=True)


def get_api_key():
    if os.environ.get("GEMINI_API_KEY"):
        return os.environ["GEMINI_API_KEY"].strip()
    env_path = ROOT / ".env"
    if env_path.exists():
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise RuntimeError("Missing GEMINI_API_KEY in .env")


def get_voice_name():
    prof = DEMO / "voice_clone" / "voice_profile.json"
    if prof.exists():
        data = json.loads(prof.read_text(encoding="utf-8"))
        vid = data.get("id") or data.get("voice", {}).get("id")
        if vid:
            print(f"[voice] Using replicated presenter voice: {vid}")
            return vid
    print("[voice] Using Gemini 3.8 TTS preset voice: Orus (clean male presenter)")
    return "Orus"


API_KEY = get_api_key()
VOICE = get_voice_name()
STORY = json.loads((DEMO / "storyboard_v2.json").read_text(encoding="utf-8"))


def post_json(url, payload, timeout=180):
    headers = {"Content-Type": "application/json", "x-goog-api-key": API_KEY}
    data = json.dumps(payload).encode("utf-8")
    for attempt in range(1, 4):
        req = request.Request(url, data=data, headers=headers, method="POST")
        try:
            with request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(2 * attempt)
                continue
            raise RuntimeError(f"HTTP {e.code} from {url}: {body[:400]}")
        except Exception:
            if attempt < 3:
                time.sleep(2 * attempt)
                continue
            raise


def extract_audio(resp_json):
    if resp_json.get("output_audio", {}).get("data"):
        return resp_json["output_audio"]["data"]
    for step in reversed(resp_json.get("steps") or resp_json.get("outputs") or []):
        if step.get("type") == "audio" and step.get("data"):
            return step["data"]
        if step.get("type") == "model_output":
            for c in reversed(step.get("content") or []):
                if c.get("type") == "audio" and c.get("data"):
                    return c["data"]
    return None


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ], text=True).strip()
    return float(out)


def gen_beat(beat):
    out_path = AUDIO_DIR / f"{beat['id']}.wav"
    t0 = time.time()
    payload = {
        "model": "gemini-3.8-flash-tts",
        "input": [{
            "type": "user_input",
            "content": [{
                "type": "text",
                "text": beat["narration"],
                "annotations": [{
                    "type": "speech_metadata",
                    "style": STORY["voiceStyle"],
                }],
            }],
        }],
        "store": False,
        "response_format": {"type": "audio"},
        "generation_config": {"speech_config": [{"voice": VOICE}]},
    }
    resp = post_json("https://generativelanguage.googleapis.com/v1beta/interactions", payload)
    b64 = extract_audio(resp)
    if not b64:
        raise RuntimeError(f"No audio returned for {beat['id']}")
    out_path.write_bytes(base64.b64decode(b64))
    dur = probe_duration(out_path)
    print(f"[tts] {beat['id']}: {dur:.2f}s ({len(beat['narration'].split())} words, {time.time()-t0:.1f}s)")
    return beat["id"], dur


def main():
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(gen_beat, b) for b in STORY["beats"]]
        results = [f.result() for f in futs]

    total = sum(d for _, d in results)
    est = total + len(results) * 0.22 - (len(results) - 1) * 0.28
    print(f"\nTOTAL SPEECH: {total:.2f}s | EST VIDEO: {est:.2f}s ({int(est//60)}m {est%60:04.1f}s)")


if __name__ == "__main__":
    main()
