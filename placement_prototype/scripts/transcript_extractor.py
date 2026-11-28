"""
Extract structured heat pump sizing, brand/refrigerant preferences, carry-in passage
dimensions, outdoor hazards, evidence quotes, and internal missing/conflicting/overlooked
flags from a Reonic meeting transcript JSON using `gemini-4-hydrogen`.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from schemas import TranscriptRequirements

TRANSCRIPT_MODEL = "gemini-4-hydrogen"

TRANSCRIPT_PROMPT = """You are an expert HVAC & heat pump site-survey copilot for Reonic.
Read the customer consultation transcript below and extract ONLY facts actually stated in the conversation.
NEVER invent or guess values that were not mentioned — leave unmentioned fields as `null`!

Pay special attention to:
1. Heat pump sizing & model clues:
   - `target_power_kw` (e.g. 6 kW, 13 kW, 19 kW) and `power_range_kw` if preliminary (e.g. [13, 16] or [6, 8]).
   - `requested_brand`: ONLY fill if a specific manufacturer is explicitly chosen/agreed for the proposed unit. If the consultant only says "our unit" without naming the brand (or only mentions a competitor like Bosch), leave `requested_brand` as `null` and put the competitor in `competitor_brand_mentioned`!
   - `requested_refrigerant` (e.g. "R290" / propane if mentioned).
   - `heating_distribution` ("radiators_only", "underfloor_only", "mixed"), `living_area_sqm`, `annual_heating_kwh`.
   - `needs_low_height_indoor_tank` (true if they mention a low tank / low cellar ceiling).
   - `stated_outdoor_depth_cm`, `stated_indoor_width_cm`, `stated_noise_max_dba`, `noise_sensitivity_high`.
2. Physical site & carry-in passage measurements:
   - `narrowest_passage_width_cm` and `narrowest_passage_height_cm` (e.g., measured door width 71 cm or 76 cm, stair beam height 185 cm).
   - `stated_neighbor_distance_m` (prefer the *measured* value if both an estimate and measurement exist, and log the discrepancy as a `conflicting` flag!).
   - `outdoor_location_notes`, `indoor_location_notes`, `mentioned_outdoor_hazards` (windows, light wells, drainage shafts, narrow side passages, boundary privacy walls, slopes, rats/mice).
3. Evidence quotes:
   - Include concise verbatim quotes with exact `time_seconds` and `speaker` for every key extracted number or constraint.
4. `transcript_flags` (use exact types: `missing`, `conflicting`, `overlooked`):
   - `missing`: Critical heat pump selection/planning info NOT discussed (e.g. brand/exact model unnamed, heat load kW missing, indoor passage width/height never measured, R290 clearance to windows/shafts never measured).
   - `conflicting`: Contradictions within the conversation (e.g. customer estimated 6 m to neighbor vs consultant measured 3.60 m; customer guessed 80 cm door vs measured 71 cm; pitch 40° vs invoice 35°; desired room temp 26°C vs consultant entered 23°C; installation timeline ASAP vs 4–6 months).
   - `overlooked`: Casually mentioned risks/details the consultant glossed over (e.g. "lizard in the light well" right next to an R290 outdoor unit placement without measuring R290 protection zone distance; neighbor allowed to build a 1.75 m wall blocking airflow; drainage shaft at 1.10 m barely clearing 1.0 m).
"""


def _format_transcript(transcript_path: Path) -> tuple[str, str]:
    raw = json.loads(transcript_path.read_text(encoding="utf-8"))
    meeting_name = raw.get("meetingName", transcript_path.stem)
    lines = []
    for seg in raw.get("segments", []):
        t = seg.get("timeSeconds", 0)
        mins = int(t // 60)
        secs = int(t % 60)
        spk = seg.get("speaker", "Speaker")
        txt = seg.get("text", "")
        lines.append(f"[{mins:02d}:{secs:02d} | {t:.1f}s] {spk}: {txt}")
    return meeting_name, "\n".join(lines)


def extract_transcript_requirements(
    transcript_path: Path, cache_dir: Path | None = None, force: bool = False
) -> TranscriptRequirements:
    """Extract structured TranscriptRequirements from a transcript JSON via `gemini-4-hydrogen`."""
    if cache_dir is not None:
        cache_dir.mkdir(parents=True, exist_ok=True)
        cache_file = cache_dir / f"{transcript_path.stem}_requirements.json"
        if cache_file.exists() and not force:
            return TranscriptRequirements.model_validate_json(cache_file.read_text(encoding="utf-8"))
    else:
        cache_file = None

    if not os.environ.get("GEMINI_API_KEY"):
        raise EnvironmentError("GEMINI_API_KEY is required to extract requirements from transcripts.")

    from google import genai  # Requires google-genai>=3.5.0

    meeting_name, formatted_text = _format_transcript(transcript_path)
    client = genai.Client()

    prompt = (
        f"{TRANSCRIPT_PROMPT}\n\n"
        f"Metadata: transcript_filename='{transcript_path.name}', meeting_name='{meeting_name}'.\n\n"
        f"=== TRANSCRIPT ===\n{formatted_text}"
    )

    interaction = client.interactions.create(
        model=TRANSCRIPT_MODEL,
        input=prompt,
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": TranscriptRequirements.model_json_schema(),
        },
    )
    reqs = TranscriptRequirements.model_validate_json(interaction.output_text)
    if cache_file is not None:
        cache_file.write_text(reqs.model_dump_json(indent=2), encoding="utf-8")
    return reqs
