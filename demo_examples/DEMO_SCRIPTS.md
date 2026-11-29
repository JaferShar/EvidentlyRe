# Reonic Field Appraisal — 5 Short Live Demo Scripts & Image Packs

Five concise (~45–60 sec) spoken scripts designed to demo every core capability of the **Reonic Field Appraisal & Smart Placement Copilot** (`/phone`, `/checklist`, `/desktop`, and `placement_prototype/`), each paired with 2 custom site photos in `demo_examples/`.

---

## Script 1 — Full Solar PV + Heat Pump Bundle (Happy Path & Cross-Block Sync)
* **Address / Brief:** `Weber Residence, Berliner Straße 42, Berlin-Pankow — Full PV + Heat Pump Appraisal`
* **Demo Highlights:** Dual-scope (`PV` + `Heat pump` + Grid registration), cross-block sync (meter ID & 1.8.0 reading), clean outdoor placement & roof planning.
* **Images (`demo_examples/script_1_pv_hp_bundle/`):**
  1. `01_south_clay_tile_roof.jpg` — Unobstructed south-facing red clay-tile roof + flat walkway.
  2. `02_garden_wall_outdoor_hp.jpg` — Clean plaster exterior wall with gravel bed for outdoor heat pump placement.

### Spoken Script (~45 sec)
> **Appraiser:** Good morning Mr. Weber! Today we're checking your home on Berliner Straße 42 for both a rooftop solar PV system and a new air-to-water heat pump. Roughly what PV size are you hoping for?
>
> **Homeowner:** Ideally 10 to 15 kWp on the south-facing red clay-tile roof, plus smart energy management so it runs the heat pump cleanly.
>
> **Appraiser:** Perfect. And when would you like the project carried out? Have you received any competing offers?
>
> **Homeowner:** As soon as possible — our 22-year-old gas boiler is struggling, and no competing offers yet.
>
> **Appraiser:** Great, I've snapped the south roof and the clean garden wall outside — plenty of space and zero windows nearby for the outdoor unit. Let's note your digital meter in the basement: number `1ISK0084729103`, current 1.8.0 reading `48,312 kWh`, and you'd like the § 14a EnWG reduced grid fee.
>
> **Homeowner:** Yes, exactly. Let's move forward!

---

## Script 2 — Speech-vs-Photo Contradiction Trap (Calibrated Safety Guardrails)
* **Address / Brief:** `Hoffmann Bungalow, Kastanienallee 18, Potsdam — Heat Pump Retrofit`
* **Demo Highlights:** Automatic **PV block removal** (Heat Pump only) + **`gemini-decision-1` speech-vs-photo contradiction cards** (homeowner claims modern cabinet & no windows, photos prove legacy wooden cabinet VDE-AR-N 4100 violation + R290 propane window clearance conflict).
* **Images (`demo_examples/script_2_contradiction_trap/`):**
  1. `01_old_wooden_meter_cabinet.jpg` — Legacy 1970s wooden meter cabinet with analog spinning-disc Ferraris meter (`34,890 kWh`) & screw-in fuses.
  2. `02_facade_with_basement_window.jpg` — Exterior side wall with a basement lightwell window directly beneath the proposed outdoor unit spot.

### Spoken Script (~45 sec)
> **Appraiser:** Hi Mrs. Hoffmann, thanks for having me at Kastanienallee 18. Just to confirm, we're only looking at replacing your old oil heating with a heat pump today — no solar PV?
>
> **Homeowner:** Correct, only the heat pump. We want to install it in two to three months.
>
> **Appraiser:** How does your electrical meter cabinet look downstairs? Any upgrades needed?
>
> **Homeowner:** Oh, no problem at all — our meter cabinet is completely modern with a digital meter, plenty of free space.
>
> **Appraiser:** *(takes photo of the old wooden cabinet in the cellar)* Got it, I've photographed the cabinet. And for the outdoor unit along the side facade — are there any basement windows or lightwells nearby?
>
> **Homeowner:** Nope, completely solid wall all the way down, totally clear for propane R290!
>
> **Appraiser:** *(takes photo of side wall showing the recessed basement window)* Great, I captured the facade photo too — our system will cross-check all clearances automatically.

---

## Script 3 — Solar PV + Home Battery & EV Wallbox (Multi-Speaker & OCR Pass)
* **Address / Brief:** `Keller Townhouse, Ismaninger Straße 74, Munich — Solar PV, Battery & Wallbox`
* **Demo Highlights:** **PV-only scope** (auto-removes Heat Pump block), **3-speaker diarization** (Appraiser + Homeowner + Partner), clean modern meter cabinet OCR (`12,450 kWh`), concrete tiles (`Frankfurter Pfanne`).
* **Images (`demo_examples/script_3_pv_battery_wallbox/`):**
  1. `01_modern_meter_cabinet_digital.jpg` — Open modern white steel German meter cabinet with crisp digital eHZ meter reading `12,450 kWh` and spare DIN rails.
  2. `02_rooftop_drone_concrete_tiles.jpg` — Elevated view of dark anthracite concrete roof tiles with a clean south roof plane and north-side chimney.

### Spoken Script (~50 sec)
> **Appraiser:** Hello Mr. and Mrs. Keller! For your PV appraisal at Ismaninger Straße 74, how much capacity are you aiming for?
>
> **Homeowner:** Honestly, as much as possible on the south roof — we have dark anthracite Frankfurter Pfanne concrete tiles and zero shading on the front slope.
>
> **Partner:** And we definitely want a 10 kWh home battery plus an 11 kW EV wallbox in the carport, with smart energy management.
>
> **Appraiser:** Wonderful. When would you like installation?
>
> **Homeowner:** In two to three months would be ideal. We don't have a competing offer yet.
>
> **Appraiser:** I just photographed your modern white steel meter cabinet — great news, it's fully VDE-compliant with spare DIN rail space and the digital meter reads `12,450 kWh` on 1.8.0. No cabinet upgrade needed!

---

## Script 4 — Compact Cellar Boiler Replacement (Indoor Unit & Uncertainty Flagging)
* **Address / Brief:** `Brandt Row House, Elbchaussee 115, Hamburg — Indoor Heat Pump Tower & Core Drill`
* **Demo Highlights:** Indoor technical feasibility, aging boiler removal, wall penetration routing, and **calibrated low-confidence / missing-info flags** (homeowner unsure about annual kWh and radiator flow temperature).
* **Images (`demo_examples/script_4_basement_boiler_retrofit/`):**
  1. `01_old_gas_boiler_cellar.jpg` — Aging 1990s floor-standing gas boiler with copper piping and red expansion vessel in a compact German cellar.
  2. `02_cellar_wall_penetration_spot.jpg` — Clear corner beside copper heating manifold against an exterior white-painted masonry cellar wall for the indoor unit & wall penetration.

### Spoken Script (~45 sec)
> **Appraiser:** Thanks for showing me the basement here on Elbchaussee 115, Mr. Brandt. I've photographed your old floor-standing gas boiler — looks like a 1990s unit with a red expansion vessel.
>
> **Homeowner:** Right, it's almost 28 years old. We want to replace it with an air-to-water heat pump in four to six months.
>
> **Appraiser:** Do you happen to know your annual gas consumption in kilowatt-hours, or what flow temperature your radiators run at in winter?
>
> **Homeowner:** Hmm, I'm not completely sure — maybe around 18,000 or 22,000 kWh? I'll have to check my utility bill tonight, and no idea on the flow temperature.
>
> **Appraiser:** No problem at all, I'll flag those as open follow-ups. Look at this corner beside the copper manifold — it's ideal for the new indoor heat pump tower, and we can run a straight wall penetration right through this exterior masonry wall.

---

## Script 5 — Quiet Garden Heat Pump Visual Proposal (Top-3 Options & Follow-Up Email)
* **Address / Brief:** `Schulz Family Home, Clayallee 209, Berlin-Zehlendorf — Visual Heat Pump Comparison`
* **Demo Highlights:** **"Model not specified"** trigger → Top-3 quiet heat pump suggestions, CAD clearance blueprint, **Before/After photorealistic site renders**, and tailored Pros/Cons homeowner email.
* **Images (`demo_examples/script_5_visual_proposal_quiet_hp/`):**
  1. `01_quiet_garden_facade_hedge.jpg` — Clean sunlit white-plaster exterior wall beside a stone garden path and green hedge ~3.5 m away (ideal before/after placement canvas).
  2. `02_sunny_terrace_south_roof.jpg` — Bright contemporary German family home showing south roof & sunny garden terrace for client proposal visuals.

### Spoken Script (~45 sec)
> **Appraiser:** Good afternoon Mrs. Schulz! You mentioned you haven't picked a specific heat pump brand or model yet — what matters most to you here on Clayallee 209?
>
> **Homeowner:** Two things: it has to be super quiet because our neighbor's hedge is only about three and a half meters from this garden wall, and I'd really love to see how it will actually look on the house before deciding with my husband.
>
> **Appraiser:** That's exactly what we can show you. I've taken a clean photo of the sunlit garden wall by the stone walkway, plus an overview of the south terrace roof in case you add solar later.
>
> **Homeowner:** Amazing — could you email me two or three quiet options comparing price, annual kWh, pros and cons, and before-and-after pictures?
>
> **Appraiser:** Absolutely! I'll generate the visual previews and send the comparison email right after we wrap up.
