"""Generates studio voiceover WAV clips for all 9 demo scenes via gemini-3.8-flash-tts
and a subtle instrumental background music track via lyria-3.5."""
import base64
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib import request, error

ROOT = Path(__file__).resolve().parent.parent
DEMO = Path(__file__).resolve().parent
AUDIO_DIR = DEMO / "audio"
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
STORY = json.loads((DEMO / "storyboard.json").read_text(encoding="utf-8"))


def post_json(url, payload, extra_headers=None, timeout=180):
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": API_KEY,
    }
    if extra_headers:
        headers.update(extra_headers)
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
        except Exception as e:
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


def gen_tts_scene(scene):
    out_path = AUDIO_DIR / f"{scene['id']}.wav"
    if out_path.exists() and out_path.stat().st_size > 10000:
        print(f"[cached] {out_path.name}")
        return out_path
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
    print(f"[tts] {out_path.name} ({out_path.stat().st_size // 1024} KB, {mime}, {time.time()-t0:.1f}s)")
    return out_path


def gen_music():
    out_path = AUDIO_DIR / "bg_music.mp3"
    if out_path.exists() and out_path.stat().st_size > 50000:
        print(f"[cached] {out_path.name}")
        return out_path
    t0 = time.time()
    try:
        payload = {
            "model": "lyria-3.5",
            "input": STORY["musicPrompt"],
            "store": False,
        }
        resp = post_json(
            "https://generativelanguage.googleapis.com/v1beta/interactions",
            payload,
            extra_headers={"Api-Revision": "2026-05-20"},
            timeout=180,
        )
        b64, mime = extract_audio(resp)
        if b64:
            ext = ".wav" if "wav" in str(mime).lower() else ".mp3"
            out_path = AUDIO_DIR / f"bg_music{ext}"
            out_path.write_bytes(base64.b64decode(b64))
            print(f"[music] {out_path.name} ({out_path.stat().st_size // 1024} KB, {mime}, {time.time()-t0:.1f}s)")
            return out_path
    except Exception as e:
        print(f"[music] Lyria skipped (will proceed with crisp voiceover only): {e}")
    return None


def main():
    with ThreadPoolExecutor(max_workers=5) as ex:
        futs = [ex.submit(gen_tts_scene, sc) for sc in STORY["scenes"]]
        music_fut = ex.submit(gen_music)
        for f in futs:
            f.result()
        music_fut.result()
    print("All demo audio assets ready!")


if __name__ == "__main__":
    main()
