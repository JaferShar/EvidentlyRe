"""Generates crisp studio voiceover WAV clips for the <= 2-minute Evidently demo
via gemini-3.8-flash-tts and reports exact total runtime."""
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
AUDIO_DIR = DEMO / "audio_2min"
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


API_KEY = get_api_key()
STORY = json.loads((DEMO / "storyboard_2min.json").read_text(encoding="utf-8"))


def post_json(url, payload, timeout=180):
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": API_KEY,
    }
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
        return resp_json["output_audio"]["data"], resp_json["output_audio"].get("mime_type", "audio/wav")
    steps = resp_json.get("steps") or resp_json.get("outputs") or []
    for step in reversed(steps):
        if step.get("type") == "audio" and step.get("data"):
            return step["data"], step.get("mime_type", "audio/wav")
        if step.get("type") == "model_output":
            for c in reversed(step.get("content") or []):
                if c.get("type") == "audio" and c.get("data"):
                    return c["data"], c.get("mime_type", "audio/wav")
    return None, None


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ], text=True).strip()
    return float(out)


def gen_tts_scene(scene):
    out_path = AUDIO_DIR / f"{scene['id']}.wav"
    t0 = time.time()
    payload = {
        "model": "gemini-3.8-flash-tts",
        "input": [
            {
                "type": "user_input",
                "content": [
                    {
                        "type": "text",
                        "text": scene["narration"],
                        "annotations": [
                            {
                                "type": "speech_metadata",
                                "style": STORY["voiceStyle"],
                            }
                        ],
                    }
                ],
            }
        ],
        "store": False,
        "response_format": {"type": "audio"},
        "generation_config": {
            "speech_config": [{"voice": STORY["voice"]}]
        },
    }
    resp = post_json("https://generativelanguage.googleapis.com/v1beta/interactions", payload)
    b64, mime = extract_audio(resp)
    if not b64:
        raise RuntimeError(f"No audio returned for {scene['id']}: {str(resp)[:300]}")
    out_path.write_bytes(base64.b64decode(b64))
    dur = probe_duration(out_path)
    print(f"[tts] {out_path.name}: {dur:.2f}s ({len(scene['narration'].split())} words, gen {time.time()-t0:.1f}s)")
    return scene["id"], dur


def main():
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(gen_tts_scene, sc) for sc in STORY["scenes"]]
        results = [f.result() for f in futs]

    total_speech = sum(d for _, d in results)
    n = len(results)
    est_video = total_speech + n * 0.35 - (n - 1) * 0.35
    print(f"\nTOTAL SPEECH: {total_speech:.2f}s | EST VIDEO DURATION: {est_video:.2f}s ({int(est_video//60)}m {est_video%60:04.1f}s)")
    if est_video > 119.5:
        print("WARNING: Over 2 minutes! Will need slight tightening.")
    else:
        print("OK: Comfortably under 2:00 maximum!")


if __name__ == "__main__":
    main()
