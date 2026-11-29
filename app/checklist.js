// Evidently Smart Checklist — h360Offer Checklist + Live Gemini Multimodal Deduction
// Uses Reonic's official checklist.example.en.json directly (zero custom checklists).
// Automatically removes segments that are not relevant to the visit (e.g. HP not mentioned at all).
//   Red   = Contradiction (Speech vs Photo) -> 1-click resolution
//   Amber = Missing required info           -> Inline fill or N/A
//   Green = Auto-deduced & verified         -> Calm 1-line rows (click to inspect proof / edit)

import {
  loadOfficialChecklistBrowser,
  filterRelevantBlocks,
  flattenFillableItems,
} from "/reonic-checklist.js";
import { SHOWCASE_CHECKLIST_SCENARIOS } from "/benchmark-scenarios-10.js";

// 10 curated showcase scenarios (selected from the 100-scenario benchmark suite)
// keyed strictly by official Reonic h360Offer item/part UUIDs
const SCENARIOS = SHOWCASE_CHECKLIST_SCENARIOS;

// Legacy inline presets retained only as fallback reference
const _LEGACY_SCENARIOS = [
  {
    id: "pv-and-hp",
    label: "1. PV + HP (Full)",
    project: "Becker House · Lindenallee 14",
    transcript: [
      "[00:14] Consultant: Let's go through the basics for your solar and heat pump offer.",
      "[00:22] Homeowner: We're hoping for around 10 to 12 kWp of solar on the roof, with smart energy management.",
      "[00:34] Homeowner: Timeline is 4 to 6 months. No competing offer yet. It's our own house, primary residence, not heritage-listed.",
      "[00:48] Consultant: How is your hot water currently supplied?",
      "[00:55] Homeowner: Mostly from the hot water storage tank next to the boiler, plus a small instantaneous water heater under the guest bathroom sink. No solar thermal on the roof.",
      "[01:15] Consultant: Scaffolding can easily go up on the flat concrete side walkway. Roof pitch is 28 degrees.",
      "[01:30] Consultant: What about the meter cabinet downstairs — do you think it needs replacing?",
      "[01:36] Homeowner: No, it was updated some years ago, it's totally fine — no replacement needed.",
      "[02:02] Homeowner: Outdoor heat pump unit can stand on the side lawn, about 7 meters from the neighbour's building.",
      "[02:18] Consultant: Meter number is 1EMH0008492715, located in the cellar under the stairs, single-family house, § 14a EnWG Module 1 with EEBUS.",
    ].join("\n"),
    photos: [
      {
        id: "photo-tile",
        title: "Roof tile close-up",
        url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
      },
      {
        id: "photo-cabinet",
        title: "Open meter cabinet",
        url: "/assets/photos/Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg",
      },
      {
        id: "photo-boiler",
        title: "Basement gas boiler",
        url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
      },
      {
        id: "photo-scaffolding",
        title: "Side facade & concrete walkway",
        url: "/assets/photos/Gemini_Generated_Image_pg4729pg4729pg47.jpeg",
      },
      {
        id: "photo-roof",
        title: "East-west gable roof surface",
        url: "/assets/photos/Gemini_Generated_Image_lvx4omlvx4omlvx4.jpeg",
      },
      {
        id: "photo-outdoor",
        title: "Side lawn for outdoor heat pump",
        url: "/assets/photos/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg",
      },
    ],
    initialDeductions: {
      // PV: Basic customer information
      "6c27d96c-a094-4a04-a792-66b929c22029": {
        status: "auto_filled",
        value: "10-15 kWp",
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[00:22] Homeowner: "around 10 to 12 kWp of solar on the roof."',
      },
      "b5e75f13-f2fc-4213-8877-e749616d3f8e": {
        status: "auto_filled",
        value: "Yes",
        source: "transcript",
        confidence: 97,
        evidenceQuote: '[00:22] Homeowner: "with smart energy management."',
      },
      "9e6950c6-70b7-4121-acb7-f4a348826585": {
        status: "auto_filled",
        value: "In 4-6 months",
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[00:34] Homeowner: "Timeline is 4 to 6 months."',
      },
      "b9ff8b42-c19f-4c29-977e-0a5eaaf41984": {
        status: "auto_filled",
        value: "No",
        source: "transcript",
        confidence: 95,
        evidenceQuote: '[00:34] Homeowner: "No competing offer yet."',
      },
      // PV: Building and scaffolding
      "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": {
        status: "auto_filled",
        value: "No",
        source: "transcript",
        confidence: 97,
        evidenceQuote: '[00:34] Homeowner: "not heritage-listed."',
      },
      "f2e029d6-2700-460b-b79b-1c1789c52e39": {
        status: "auto_filled",
        value: "Owner and primary residence",
        source: "transcript",
        confidence: 98,
        evidenceQuote: '[00:34] Homeowner: "It\'s our own house, primary residence."',
      },
      "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13": {
        status: "auto_filled",
        value: "Yes",
        source: "both",
        confidence: 95,
        matchedPhotoIds: ["photo-scaffolding"],
        evidenceQuote: '[01:15] Consultant: "Scaffolding can easily go up on the flat concrete side walkway."',
        visualNote: "Flat paved walkway and unobstructed eave visible in side facade photo.",
      },
      "b3d365c5-3e1b-44f1-a790-d3f8cb089a81": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 95,
        matchedPhotoIds: ["photo-scaffolding"],
        visualNote: "Matched flat concrete side walkway photo to scaffolding area slot.",
      },
      // PV: Roof planning
      "842e9534-7f80-452a-b4af-4f8159b44e9a": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 94,
        matchedPhotoIds: ["photo-roof"],
        visualNote: "East-west gable roof surface photo routed.",
      },
      "faf31360-166e-49e0-b2e1-0448c2138fc5": {
        status: "auto_filled",
        value: "28°",
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[01:15] Consultant: "Roof pitch is 28 degrees."',
      },
      "d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b": {
        status: "auto_filled",
        value: "Frankfurt pan tile",
        source: "photo",
        confidence: 97,
        matchedPhotoIds: ["photo-tile"],
        visualNote: "Grey interlocking concrete wave tiles (Frankfurter Pfanne) clearly visible in close-up photo.",
      },
      "8386b490-4831-4fd2-b8b1-2b2029872d15": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 98,
        matchedPhotoIds: ["photo-tile"],
        visualNote: "Close-up photo of roof tile automatically attached.",
      },
      // PV: Meter cabinet
      "9b1143a1-f60c-4c6a-8344-c20a9f6817ee": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 96,
        matchedPhotoIds: ["photo-cabinet"],
        visualNote: "Open meter cabinet photo automatically matched.",
      },
      "9e18fc3f-02f8-4064-bc94-9179ee9393de": {
        status: "contradiction",
        value: "Yes",
        source: "both",
        confidence: 84,
        matchedPhotoIds: ["photo-cabinet"],
        spokenValue: "No",
        spokenReason: '[01:36] Homeowner: "Updated some years ago, totally fine — no replacement needed."',
        photoValue: "Yes",
        photoReason: "Photo shows a vintage wooden backboard, 8 porcelain Diazed fuses & an old Ferraris disc meter — requires VDE-AR-N 4100 replacement.",
        recommendedValue: "Yes",
      },
      "adf45a2f-3f33-4c4f-a737-c1ea25e40034": {
        status: "auto_filled",
        value: "1EMH0008492715",
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[02:18] Consultant: "Meter number is 1EMH0008492715."',
      },
      // HP: Basic planning information
      "b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a": {
        status: "auto_filled",
        values: ["Hot water storage tank", "Instantaneous water heater"],
        source: "transcript",
        confidence: 95,
        evidenceQuote: '[00:55] Homeowner: "hot water storage tank next to the boiler, plus a small instantaneous water heater."',
      },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": {
        status: "auto_filled",
        value: "No",
        source: "transcript",
        confidence: 97,
        evidenceQuote: '[00:55] Homeowner: "No solar thermal on the roof."',
      },
      "aeea755f-d220-41f8-9175-f22d35fbc349": {
        status: "auto_filled",
        value: "Storage tank beside boiler + under-sink instantaneous heater in guest WC",
        source: "transcript",
        confidence: 93,
        evidenceQuote: '[00:55] Homeowner: "hot water storage tank next to the boiler, plus a small instantaneous water heater under the guest bathroom sink."',
      },
      // HP: Indoor technical feasibility
      "a154952f-5a94-4b6b-b528-904b8e5683f7": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 96,
        matchedPhotoIds: ["photo-boiler"],
        visualNote: "Basement gas boiler photo attached.",
      },
      "4de79312-09c1-4786-af04-56ff91d32a12": {
        status: "missing",
        value: "",
        source: "none",
        confidence: 0,
        missingHint: "Passage width & ceiling clearance to boiler room were not mentioned. Enter measurements or click '+ Add missing passage'.",
      },
      // HP: Outdoor technical feasibility
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 95,
        matchedPhotoIds: ["photo-outdoor"],
        visualNote: "Flat side lawn along blank stucco wall matched to outdoor HP location.",
      },
      "a2aa5384-bca5-49f5-8528-3055955fa440": {
        status: "auto_filled",
        value: "5-10 m",
        source: "transcript",
        confidence: 95,
        evidenceQuote: '[02:02] Homeowner: "about 7 meters from the neighbour\'s building."',
      },
      // Grid registration (PV & HP shared fields)
      "5b22bc4f-0c46-4db2-acca-80a4c1ad48a5": { status: "auto_filled", value: "Module 1", source: "transcript", confidence: 95, evidenceQuote: '[02:18] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "f44ea8c2-194d-4f0a-acb8-e9c93513b6d4": { status: "auto_filled", value: "EEBUS (digital)", source: "transcript", confidence: 96, evidenceQuote: '[02:18] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "02312763-1094-45f4-89a8-7df62a843f2e": { status: "auto_filled", value: "1EMH0008492715", source: "transcript", confidence: 96, evidenceQuote: '[02:18] Consultant: "Meter number is 1EMH0008492715."' },
      "28e68255-1c6f-4cec-93a1-f13444060f26": { status: "auto_filled", value: "Cellar under stairs", source: "transcript", confidence: 95, evidenceQuote: '[02:18] Consultant: "located in the cellar under the stairs."' },
      "95a7efc3-2acd-4307-a42a-d973f618f6bc": { status: "auto_filled", value: "Single-family house", source: "transcript", confidence: 96, evidenceQuote: '[02:18] Consultant: "single-family house."' },
      "493519fa-c6eb-463f-bc3b-1585317f8716": { status: "auto_filled", value: "Module 1", source: "transcript", confidence: 95, evidenceQuote: '[02:18] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "562091a5-de37-4c4a-93a9-500f85b53a52": { status: "auto_filled", value: "EEBUS (digital)", source: "transcript", confidence: 96, evidenceQuote: '[02:18] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { status: "auto_filled", value: "1EMH0008492715", source: "transcript", confidence: 96, evidenceQuote: '[02:18] Consultant: "Meter number is 1EMH0008492715."' },
      "56a5c6e3-8b48-4181-9015-1ba7b54b6282": { status: "auto_filled", value: "Cellar under stairs", source: "transcript", confidence: 95, evidenceQuote: '[02:18] Consultant: "located in the cellar under the stairs."' },
    },
  },
  {
    id: "pv-only",
    label: "2. PV Only (HP Removed)",
    project: "Weber House · Sonnenweg 8",
    transcript: [
      "[00:10] Homeowner: We want solar panels on our roof — put as much PV on the roof as possible, please, with smart energy management.",
      "[00:25] Homeowner: We own the house and live here as our primary residence, no heritage listing, no competing offers, and we want to start in 2 to 3 months.",
      "[00:40] Consultant: Scaffolding can easily be put up along the paved side wall. Roof pitch is 30 degrees.",
      "[00:55] Homeowner: The roof has classic beaver tail clay tiles.",
      "[01:12] Consultant: Meter cabinet in the basement is a modern white 2-bay cabinet with spare space — no replacement needed. Meter number is 1EBZ0109284410, single-family house.",
    ].join("\n"),
    photos: [
      {
        id: "photo-tile",
        title: "Roof tile close-up",
        url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
      },
      {
        id: "photo-roof",
        title: "Roof surface to cover",
        url: "/assets/photos/Gemini_Generated_Image_lvx4omlvx4omlvx4.jpeg",
      },
      {
        id: "photo-scaffolding",
        title: "Side facade scaffolding area",
        url: "/assets/photos/Gemini_Generated_Image_pg4729pg4729pg47.jpeg",
      },
      {
        id: "photo-cabinet-modern",
        title: "Modern open meter cabinet",
        url: "/assets/photos/Gemini_Generated_Image_sevd9xsevd9xsevd.jpeg",
      },
    ],
    initialDeductions: {
      "6c27d96c-a094-4a04-a792-66b929c22029": { status: "auto_filled", value: "As much as possible", source: "transcript", confidence: 98, evidenceQuote: '[00:10] Homeowner: "put as much PV on the roof as possible."' },
      "b5e75f13-f2fc-4213-8877-e749616d3f8e": { status: "auto_filled", value: "Yes", source: "transcript", confidence: 97, evidenceQuote: '[00:10] Homeowner: "with smart energy management."' },
      "9e6950c6-70b7-4121-acb7-f4a348826585": { status: "auto_filled", value: "In 2-3 months", source: "transcript", confidence: 96, evidenceQuote: '[00:25] Homeowner: "start in 2 to 3 months."' },
      "b9ff8b42-c19f-4c29-977e-0a5eaaf41984": { status: "auto_filled", value: "No", source: "transcript", confidence: 96, evidenceQuote: '[00:25] Homeowner: "no competing offers."' },
      "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": { status: "auto_filled", value: "No", source: "transcript", confidence: 97, evidenceQuote: '[00:25] Homeowner: "no heritage listing."' },
      "f2e029d6-2700-460b-b79b-1c1789c52e39": { status: "auto_filled", value: "Owner and primary residence", source: "transcript", confidence: 98, evidenceQuote: '[00:25] Homeowner: "We own the house and live here as our primary residence."' },
      "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13": { status: "auto_filled", value: "Yes", source: "both", confidence: 97, matchedPhotoIds: ["photo-scaffolding"], evidenceQuote: '[00:40] Consultant: "Scaffolding can easily be put up along the paved side wall."' },
      "b3d365c5-3e1b-44f1-a790-d3f8cb089a81": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 96, matchedPhotoIds: ["photo-scaffolding"], visualNote: "Flat paved side wall matched to scaffolding area." },
      "842e9534-7f80-452a-b4af-4f8159b44e9a": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 96, matchedPhotoIds: ["photo-roof"], visualNote: "Roof surface to cover attached." },
      "faf31360-166e-49e0-b2e1-0448c2138fc5": { status: "auto_filled", value: "30°", source: "transcript", confidence: 96, evidenceQuote: '[00:40] Consultant: "Roof pitch is 30 degrees."' },
      "d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b": {
        status: "contradiction",
        value: "Frankfurt pan tile",
        source: "both",
        confidence: 88,
        matchedPhotoIds: ["photo-tile"],
        spokenValue: "Beaver tail",
        spokenReason: '[00:55] Homeowner: "The roof has classic beaver tail clay tiles."',
        photoValue: "Frankfurt pan tile",
        photoReason: "Roof close-up clearly shows interlocking grey concrete wave tiles (Frankfurter Pfanne), not flat rounded beaver-tail tiles.",
        recommendedValue: "Frankfurt pan tile",
      },
      "8386b490-4831-4fd2-b8b1-2b2029872d15": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 97, matchedPhotoIds: ["photo-tile"], visualNote: "Roof tile close-up attached." },
      "9b1143a1-f60c-4c6a-8344-c20a9f6817ee": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 98, matchedPhotoIds: ["photo-cabinet-modern"], visualNote: "Modern white 2-bay meter cabinet attached." },
      "9e18fc3f-02f8-4064-bc94-9179ee9393de": { status: "auto_filled", value: "No", source: "both", confidence: 98, matchedPhotoIds: ["photo-cabinet-modern"], evidenceQuote: '[01:12] Consultant: "modern white 2-bay cabinet with spare space — no replacement needed."', visualNote: "Confirmed modern compliant 2-bay cabinet." },
      "adf45a2f-3f33-4c4f-a737-c1ea25e40034": { status: "auto_filled", value: "1EBZ0109284410", source: "transcript", confidence: 96, evidenceQuote: '[01:12] Consultant: "Meter number is 1EBZ0109284410."' },
      "02312763-1094-45f4-89a8-7df62a843f2e": { status: "auto_filled", value: "1EBZ0109284410", source: "transcript", confidence: 96, evidenceQuote: '[01:12] Consultant: "Meter number is 1EBZ0109284410."' },
      "28e68255-1c6f-4cec-93a1-f13444060f26": { status: "auto_filled", value: "Basement", source: "transcript", confidence: 94, evidenceQuote: '[01:12] Consultant: "Meter cabinet in the basement."' },
      "95a7efc3-2acd-4307-a42a-d973f618f6bc": { status: "auto_filled", value: "Single-family house", source: "transcript", confidence: 96, evidenceQuote: '[01:12] Consultant: "single-family house."' },
    },
  },
  {
    id: "hp-only",
    label: "3. HP Only (PV Removed)",
    project: "Hoffmann House · Kastanienstr. 22",
    transcript: [
      "[00:12] Homeowner: We only want a heat pump to replace our old oil boiler — no PV panels.",
      "[00:35] Homeowner: Hot water comes from our hot water storage tank, and we have 3 solar thermal collectors on the roof.",
      "[01:05] Consultant: Measuring the narrowest doorway to the boiler room: 92 cm wide by 200 cm high.",
      "[01:30] Consultant: Indoor unit goes on the prepared tiled pad in the boiler room; outdoor unit stands on the paved side path about 6 meters from the neighbour's house.",
      "[01:55] Consultant: Grid registration under § 14a EnWG Module 1 with EEBUS. Meter number FER-804921-DE in the cellar hallway.",
    ].join("\n"),
    photos: [
      {
        id: "photo-solar-thermal",
        title: "Solar thermal collectors on roof",
        url: "/assets/photos/Gemini_Generated_Image_7y7qae7y7qae7y7q.jpeg",
      },
      {
        id: "photo-boiler",
        title: "Existing oil boiler",
        url: "/assets/photos/Gemini_Generated_Image_2lwd9u2lwd9u2lwd.jpeg",
      },
      {
        id: "photo-indoor-pad",
        title: "Basement tiled pad for HP indoor unit",
        url: "/assets/photos/Gemini_Generated_Image_b30evsb30evsb30e.jpeg",
      },
      {
        id: "photo-outdoor-path",
        title: "Paved side path for outdoor HP",
        url: "/assets/photos/Gemini_Generated_Image_boe3nlboe3nlboe3.jpeg",
      },
    ],
    initialDeductions: {
      "b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a": { status: "auto_filled", values: ["Hot water storage tank"], source: "transcript", confidence: 97, evidenceQuote: '[00:35] Homeowner: "Hot water comes from our hot water storage tank."' },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": { status: "auto_filled", value: "Yes", source: "both", confidence: 99, matchedPhotoIds: ["photo-solar-thermal"], evidenceQuote: '[00:35] Homeowner: "we have 3 solar thermal collectors on the roof."', visualNote: "Flat-plate solar thermal collectors visible on roof." },
      "4a8e978c-35ba-49ef-b311-dc0b423a03d7": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 98, matchedPhotoIds: ["photo-solar-thermal"], visualNote: "Exterior solar thermal collector photo attached." },
      "aeea755f-d220-41f8-9175-f22d35fbc349": { status: "auto_filled", value: "Hot water storage tank coupled with 3 solar thermal collectors", source: "transcript", confidence: 95, evidenceQuote: '[00:35] Homeowner: "Hot water comes from our hot water storage tank, and we have 3 solar thermal collectors."' },
      "a154952f-5a94-4b6b-b528-904b8e5683f7": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 97, matchedPhotoIds: ["photo-boiler"], visualNote: "Existing floor-standing oil boiler & tanks photo attached." },
      "4de79312-09c1-4786-af04-56ff91d32a12": { status: "auto_filled", value: "92 cm wide × 200 cm high", source: "transcript", confidence: 98, evidenceQuote: '[01:05] Consultant: "narrowest doorway to the boiler room: 92 cm wide by 200 cm high."' },
      "7715652d-e2de-475b-9653-781ce74620f3": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 97, matchedPhotoIds: ["photo-indoor-pad"], visualNote: "Prepared tiled basement installation pad matched." },
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": { status: "auto_filled", value: "1 photo routed", source: "photo", confidence: 96, matchedPhotoIds: ["photo-outdoor-path"], visualNote: "Paved side gable path matched to outdoor HP location." },
      "a2aa5384-bca5-49f5-8528-3055955fa440": { status: "auto_filled", value: "5-10 m", source: "transcript", confidence: 96, evidenceQuote: '[01:30] Consultant: "about 6 meters from the neighbour\'s house."' },
      "493519fa-c6eb-463f-bc3b-1585317f8716": { status: "auto_filled", value: "Module 1", source: "transcript", confidence: 97, evidenceQuote: '[01:55] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "562091a5-de37-4c4a-93a9-500f85b53a52": { status: "auto_filled", value: "EEBUS (digital)", source: "transcript", confidence: 97, evidenceQuote: '[01:55] Consultant: "§ 14a EnWG Module 1 with EEBUS."' },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { status: "auto_filled", value: "FER-804921-DE", source: "transcript", confidence: 96, evidenceQuote: '[01:55] Consultant: "Meter number FER-804921-DE."' },
      "56a5c6e3-8b48-4181-9015-1ba7b54b6282": { status: "auto_filled", value: "Cellar hallway", source: "transcript", confidence: 95, evidenceQuote: '[01:55] Consultant: "in the cellar hallway."' },
    },
  },
];

// =========================================================
// APP STATE
// =========================================================
const state = {
  officialTemplate: null, // Loaded directly from /assets/data/checklist.example.en.json
  variant: "triage", // "triage" | "hierarchy"
  scenarioId: SCENARIOS[0].id,
  projectName: SCENARIOS[0].project,
  transcript: SCENARIOS[0].transcript,
  photos: structuredClone(SCENARIOS[0].photos),
  relevantSegmentIds: [],
  removedSegments: [],
  restoredSegmentIds: new Set(),
  items: [],
  sortMode: "attention", // "attention" | "order"
  filterStatus: "all", // "all" | "contradiction" | "missing" | "auto_filled"
  expandedIds: new Set(),
  // Hierarchy drill-down navigation state
  hierBlockId: null,
  hierExpandedSegIds: new Set(),
  hierItemId: null,
  inputsHidden: false,
  isDeducing: false,
  lastDeduceNote: "Evidently h360Offer template · Click to run live Gemini 4",
  signed: false,
  signedBy: "",
  signedAt: "",
  sigHasStroke: false,
};

const $ = (id) => document.getElementById(id);

const esc = (str) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

// =========================================================
// BUILD ITEMS FROM OFFICIAL REONIC TEMPLATE + WHOLE-BLOCK FILTERING
// =========================================================
function buildItemsFromOfficialTemplate(deductionsMap, { relevantBlockIds = null, relevantSegmentIds = null, removedBlocks = null } = {}) {
  if (!state.officialTemplate) return [];

  let activeBlockIds = relevantBlockIds;
  let activeSegIds = relevantSegmentIds;
  let prunedBlocks = removedBlocks;

  if (!activeSegIds && Array.isArray(activeBlockIds) && activeBlockIds.length > 0) {
    const blkSet = new Set(activeBlockIds);
    activeSegIds = (state.officialTemplate.blocks || [])
      .filter((b) => blkSet.has(b.id))
      .flatMap((b) => (b.segments || []).map((s) => s.id));
  } else if (!activeSegIds) {
    const filtered = filterRelevantBlocks(
      state.officialTemplate,
      { transcript: state.transcript, photos: state.photos }
    );
    activeBlockIds = filtered.relevantBlockIds;
    activeSegIds = filtered.relevantSegmentIds;
    prunedBlocks = filtered.removedBlocks;
  } else if (!activeBlockIds) {
    const segSet = new Set(activeSegIds);
    activeBlockIds = (state.officialTemplate.blocks || [])
      .filter((b) => (b.segments || []).some((s) => segSet.has(s.id)))
      .map((b) => b.id);
  }

  state.relevantBlockIds = activeBlockIds || [];
  state.relevantSegmentIds = activeSegIds || [];
  state.removedBlocks = prunedBlocks || [];
  state.removedSegments = [];

  const fillable = flattenFillableItems(state.officialTemplate, {
    allowedSegmentIds: activeSegIds,
  });

  return fillable.map((tpl) => {
    const d = deductionsMap[tpl.id] || {};
    const hasVal =
      tpl.type === "Checkbox"
        ? Array.isArray(d.values) && d.values.length > 0
        : tpl.type === "Image"
          ? Array.isArray(d.matchedPhotoIds) && d.matchedPhotoIds.length > 0
          : Boolean(d.value && String(d.value).trim());

    return {
      ...structuredClone(tpl),
      section: tpl.segmentName,
      status: d.status || (hasVal ? "auto_filled" : "missing"),
      value: d.value ?? "",
      values: Array.isArray(d.values) ? [...d.values] : [],
      matchedPhotoIds: Array.isArray(d.matchedPhotoIds) ? [...d.matchedPhotoIds] : [],
      source: d.source || "none",
      confidence: d.confidence ?? 0,
      calibrated: Boolean(d.calibrated),
      calibrationMethod: d.calibrationMethod || "",
      contradictionProb: typeof d.contradictionProb === "number" ? d.contradictionProb : null,
      probabilities: d.probabilities || null,
      groundingChecks: d.groundingChecks || null,
      evidence: d.evidence || null,
      evidenceQuote: d.evidenceQuote || "",
      visualNote: d.visualNote || "",
      spokenValue: d.spokenValue || "",
      spokenReason: d.spokenReason || "",
      photoValue: d.photoValue || "",
      photoReason: d.photoReason || "",
      recommendedValue: d.recommendedValue || "",
      missingHint:
        d.missingHint ||
        (tpl.required
          ? "Not found in transcript or photos yet. Fill inline or mark N/A."
          : "Optional field — not mentioned in transcript or photos."),
      na: false,
    };
  });
}

function isItemConditionallyVisible(item) {
  if (!item.conditionalAction) return true;
  const { action, itemId, equals } = item.conditionalAction;
  const target = state.items.find((it) => it.id === itemId);
  if (!target) return true;
  const matches = target.type === "Checkbox" ? target.values.includes(equals) : target.value === equals;
  return action === "show" ? matches : !matches;
}

function getVisibleItems() {
  return state.items.filter(isItemConditionallyVisible);
}

function loadScenario(scenarioId) {
  if (!state.officialTemplate) return;
  const sc = SCENARIOS.find((s) => s.id === scenarioId) || SCENARIOS[0];
  state.scenarioId = sc.id;
  state.projectName = sc.project;
  state.transcript = sc.transcript;
  state.photos = structuredClone(sc.photos);
  state.restoredSegmentIds.clear();
  state.items = buildItemsFromOfficialTemplate(sc.initialDeductions, {
    relevantBlockIds: Array.isArray(sc.relevantBlockIds) ? sc.relevantBlockIds : null,
    removedBlocks: Array.isArray(sc.removedBlocks) ? sc.removedBlocks : null,
  });
  state.filterStatus = "all";
  state.expandedIds.clear();
  state.hierBlockId = null;
  state.hierExpandedSegIds.clear();
  state.hierItemId = null;
  state.signed = false;
  state.signedBy = "";
  state.signedAt = "";
  state.lastDeduceNote = "Evidently h360Offer template · Click to run live Gemini 4";

  $("transcript-input").value = state.transcript;
  renderAll();
}

// =========================================================
// LIVE MULTIMODAL GEMINI DEDUCTION (OFFICIAL REONIC CHECKLIST)
// =========================================================
async function runLiveGeminiDeduction() {
  if (state.isDeducing || !state.officialTemplate) return;
  state.isDeducing = true;
  state.transcript = $("transcript-input").value;
  state.signed = false;
  renderDeduceButton();

  const startedAt = performance.now();
  try {
    const payload = {
      transcript: state.transcript,
      forceIncludeSegmentIds: [...state.restoredSegmentIds],
      photos: state.photos.map((p) => ({
        id: p.id,
        title: p.title,
        url: p.url || "",
        dataBase64: p.dataBase64 || "",
        mimeType: p.mimeType || "image/jpeg",
      })),
    };

    const res = await fetch("/api/checklist/deduce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    const byId = {};
    for (const r of data.results || []) {
      byId[r.itemId] = r;
    }

    state.items = buildItemsFromOfficialTemplate(byId, {
      relevantBlockIds: data.relevantBlockIds,
      relevantSegmentIds: data.relevantSegmentIds,
      removedBlocks: data.removedBlocks,
    });
    state.filterStatus = "all";
    state.expandedIds.clear();
    state.hierBlockId = null;
    state.hierItemId = null;

    const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
    const activeBlockCount = state.relevantBlockIds.length;
    const blockTag = ` · ${activeBlockCount} active block${activeBlockCount === 1 ? "" : "s"}`;
    state.lastDeduceNote = `Deduced live in ${elapsedSec}s${blockTag}`;
    showToast(`Official checklist deduced in ${elapsedSec}s${blockTag}`);
  } catch (err) {
    console.error("[checklist] Gemini deduction failed:", err);
    state.lastDeduceNote = `Live call failed: ${err.message}`;
    showToast(`Gemini error: ${err.message}`);
  } finally {
    state.isDeducing = false;
    renderAll();
  }
}

// =========================================================
// EVALUATION HELPERS
// =========================================================
function getPhotoById(id) {
  return state.photos.find((p) => p.id === id) || null;
}

function getEffectiveStatus(item) {
  if (item.na) return "auto_filled";
  if (item.status === "contradiction") return "contradiction";
  if (item.type === "Radio") return item.value ? "auto_filled" : "missing";
  if (item.type === "Freetext") return item.value && item.value.trim() ? "auto_filled" : "missing";
  if (item.type === "Image") return item.matchedPhotoIds.length > 0 ? "auto_filled" : "missing";
  if (item.type === "Checkbox") return item.values.length > 0 ? "auto_filled" : item.required ? "missing" : "auto_filled";
  return item.status;
}

function getDisplayValue(item) {
  if (item.na) return "Marked N/A";
  if (item.type === "Checkbox") {
    return item.values.length ? item.values.join(" · ") : "None selected (optional)";
  }
  if (item.type === "Image") {
    const count = item.matchedPhotoIds.length;
    return count ? `${count} photo${count > 1 ? "s" : ""} attached` : "No photo";
  }
  return item.value || "—";
}

function getSourceLabel(item) {
  if (item.na) return "N/A";
  if (item.source === "manual") return "✓ Confirmed";
  if (item.source === "photo") return "📷 Photo";
  if (item.source === "both") return "🎙 + 📷 Verified";
  if (item.source === "transcript") {
    const tsMatch = item.evidenceQuote.match(/\[(\d{2}:\d{2})\]/);
    return tsMatch ? `🎙 ${tsMatch[1]}` : "🎙 Transcript";
  }
  return "Optional";
}

function evaluateChecklist() {
  const visible = getVisibleItems();
  let contradictions = 0;
  let missing = 0;
  let verified = 0;
  let requiredBlockers = 0;

  for (const item of visible) {
    const st = getEffectiveStatus(item);
    if (st === "contradiction") {
      contradictions += 1;
      requiredBlockers += 1;
    } else if (st === "missing") {
      missing += 1;
      if (item.required) requiredBlockers += 1;
    } else {
      verified += 1;
    }
  }

  return {
    total: visible.length,
    contradictions,
    missing,
    verified,
    requiredBlockers,
    canSign: requiredBlockers === 0 && contradictions === 0,
  };
}

// =========================================================
// RENDERING
// =========================================================
function renderAll() {
  const isHierarchy = state.variant === "hierarchy";

  document.querySelectorAll("[data-variant]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.variant === state.variant);
  });

  $("btn-toggle-inputs").classList.toggle("hidden", isHierarchy);
  $("main-layout").classList.toggle("inputs-collapsed", isHierarchy || state.inputsHidden);
  document.querySelector(".view-toggle")?.classList.toggle("hidden", isHierarchy);

  renderScenarioSwitcher();
  renderRailPhotos();
  renderDeduceButton();
  renderHealthHeader();
  renderPrunedBanner();
  renderChecklistBody();
  renderSignoffCard();
}

function renderScenarioSwitcher() {
  const idx = Math.max(0, SCENARIOS.findIndex((s) => s.id === state.scenarioId));
  $("scenario-switcher").innerHTML = `
    <button type="button" class="scenario-nav-btn" id="btn-sc-prev" title="Previous scenario" aria-label="Previous scenario">&#8249;</button>
    <select class="scenario-select" id="scenario-select" aria-label="Select showcase scenario">
      ${SCENARIOS.map(
        (sc) => `
          <option value="${esc(sc.id)}" ${state.scenarioId === sc.id ? "selected" : ""}>
            ${esc(sc.label)}
          </option>
        `
      ).join("")}
    </select>
    <button type="button" class="scenario-nav-btn" id="btn-sc-next" title="Next scenario" aria-label="Next scenario">&#8250;</button>
  `;

  $("scenario-select")?.addEventListener("change", (e) => loadScenario(e.target.value));
  $("btn-sc-prev")?.addEventListener("click", () => {
    const prev = SCENARIOS[(idx - 1 + SCENARIOS.length) % SCENARIOS.length];
    if (prev) loadScenario(prev.id);
  });
  $("btn-sc-next")?.addEventListener("click", () => {
    const next = SCENARIOS[(idx + 1) % SCENARIOS.length];
    if (next) loadScenario(next.id);
  });
}

function renderRailPhotos() {
  $("photo-count").textContent = String(state.photos.length);
  const el = $("rail-photos");
  if (state.photos.length === 0) {
    el.innerHTML = `<div style="grid-column:1/-1;font-size:12px;color:var(--ink-3);padding:10px;border:1px dashed var(--line);border-radius:10px;text-align:center">No site photos attached</div>`;
    return;
  }

  el.innerHTML = state.photos
    .map(
      (ph) => `
      <div class="rail-photo-item" data-zoom-id="${esc(ph.id)}" title="${esc(ph.title)}">
        <img src="${esc(ph.dataBase64 || ph.url)}" alt="${esc(ph.title)}" />
        <div class="rail-photo-cap">${esc(ph.title)}</div>
        <button type="button" class="rail-photo-del" data-del-photo="${esc(ph.id)}" aria-label="Remove photo">✕</button>
      </div>
    `
    )
    .join("");

  el.querySelectorAll("[data-del-photo]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.delPhoto;
      state.photos = state.photos.filter((p) => p.id !== id);
      state.items.forEach((it) => {
        it.matchedPhotoIds = it.matchedPhotoIds.filter((pid) => pid !== id);
      });
      renderAll();
    });
  });

  el.querySelectorAll("[data-zoom-id]").forEach((tile) => {
    tile.addEventListener("click", () => {
      const ph = getPhotoById(tile.dataset.zoomId);
      if (ph) openPhotoModal(ph);
    });
  });
}

function renderDeduceButton() {
  const btn = $("btn-deduce");
  btn.disabled = state.isDeducing;
  btn.classList.toggle("loading", state.isDeducing);
  $("btn-deduce-label").textContent = state.isDeducing
    ? "Filtering segments & deducing…"
    : "Deduce Checklist with Gemini";
  $("deduce-meta").textContent = state.lastDeduceNote;
}

function renderPrunedBanner() {
  const banner = $("pruned-banner");
  if (!banner) return;
  // Unmentioned blocks are completely hidden to avoid confusing the consultant
  banner.classList.add("hidden");
  banner.innerHTML = "";
}

function renderHealthHeader() {
  const ev = evaluateChecklist();
  const circumference = 2 * Math.PI * 26; // 163.36
  const ratio = ev.total > 0 ? ev.verified / ev.total : 1;
  const ring = $("ring-fg");
  ring.style.strokeDashoffset = String(circumference * (1 - ratio));
  ring.classList.toggle("all-done", ev.canSign);
  $("ring-text").textContent = `${ev.verified}/${ev.total}`;

  const activeBlocksCount = (state.relevantBlockIds || []).length;
  $("health-eyebrow").textContent = `${state.projectName} · Evidently Checklist (${activeBlocksCount} block${activeBlocksCount === 1 ? "" : "s"} active · ${ev.total} tasks)`;

  const attentionCount = ev.contradictions + ev.missing;
  if (state.signed) {
    $("health-headline").textContent = "Signed & ready to export";
    $("health-sub").textContent = `Confirmed by ${state.signedBy} (${state.signedAt}). All ${ev.total} active checklist tasks locked.`;
  } else if (attentionCount === 0) {
    $("health-headline").textContent = "Everything looks great — ready to sign";
    $("health-sub").textContent = `All ${ev.total} active tasks automatically deduced or confirmed with zero contradictions.`;
  } else {
    const parts = [];
    if (ev.contradictions > 0) parts.push(`${ev.contradictions} contradiction${ev.contradictions > 1 ? "s" : ""}`);
    if (ev.missing > 0) parts.push(`${ev.missing} missing item${ev.missing > 1 ? "s" : ""}`);
    $("health-headline").textContent = `${attentionCount} item${attentionCount > 1 ? "s" : ""} need${attentionCount === 1 ? "s" : ""} a quick look`;
    $("health-sub").textContent = `${ev.verified} auto-filled from transcript & photos · resolve ${parts.join(" and ")} below.`;
  }

  document.querySelectorAll(".vt-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sort === state.sortMode);
  });

  const pills = [
    { key: "contradiction", cls: "red", label: "Contradictions", count: ev.contradictions, hasItems: ev.contradictions > 0 },
    { key: "missing", cls: "amber", label: "Missing", count: ev.missing, hasItems: ev.missing > 0 },
    { key: "auto_filled", cls: "green", label: "Auto-Filled", count: ev.verified, hasItems: ev.verified > 0 },
  ];

  $("traffic-bar").innerHTML = pills
    .map(
      (p) => `
      <button
        type="button"
        class="traffic-pill ${p.cls} ${p.hasItems ? "has-items" : "muted"} ${state.variant === "triage" && state.filterStatus === p.key ? "selected" : ""}"
        data-filter="${p.key}"
        title="${state.variant === "hierarchy" && p.hasItems ? `Jump to ${p.label.toLowerCase()}` : `Filter by ${p.label.toLowerCase()}`}"
      >
        <span class="traffic-left">
          <span class="traffic-dot"></span>
          <span class="traffic-label">${p.label}</span>
        </span>
        <span class="traffic-count">${p.count}</span>
      </button>
    `
    )
    .join("");

  $("traffic-bar").querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.filter;
      if (state.variant === "hierarchy") {
        const match = getVisibleItems().find((it) => getEffectiveStatus(it) === k);
        if (!match) return;
        state.hierBlockId = match.blockId;
        state.hierExpandedSegIds.add(match.segmentId);
        state.hierItemId = match.id;
        renderChecklistBody();
        return;
      }
      state.filterStatus = state.filterStatus === k ? "all" : k;
      renderHealthHeader();
      renderChecklistBody();
    });
  });
}

function renderChecklistBody() {
  const container = $("checklist-body");
  if (state.variant === "hierarchy") {
    renderHierarchyView(container);
    return;
  }
  const visible = getVisibleItems();
  const filtered = visible.filter((it) => {
    if (state.filterStatus === "all") return true;
    return getEffectiveStatus(it) === state.filterStatus;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="verified-stack" style="padding:28px;text-align:center;color:var(--ink-2);font-size:13.5px">
        Nothing in this filter. <button type="button" class="text-btn" id="btn-clear-filter">Show all items</button>
      </div>
    `;
    $("btn-clear-filter")?.addEventListener("click", () => {
      state.filterStatus = "all";
      renderHealthHeader();
      renderChecklistBody();
    });
    return;
  }

  if (state.sortMode === "attention") {
    const conflicts = filtered.filter((it) => getEffectiveStatus(it) === "contradiction");
    const missingReq = filtered.filter((it) => getEffectiveStatus(it) === "missing" && it.required);
    const missingOpt = filtered.filter((it) => getEffectiveStatus(it) === "missing" && !it.required);
    const missing = [...missingReq, ...missingOpt];
    const verified = filtered.filter((it) => getEffectiveStatus(it) === "auto_filled");

    let html = "";

    if (conflicts.length > 0 || missing.length > 0) {
      html += `
        <section class="section-group">
          <div class="section-heading">
            <span class="section-heading-left urgent">Needs Your Decision (${conflicts.length + missing.length})</span>
            <span class="section-note">Required items shown first · 1-click fixes</span>
          </div>
          ${conflicts.map(renderConflictCard).join("")}
          ${missing.map(renderMissingCard).join("")}
        </section>
      `;
    }

    if (verified.length > 0) {
      html += `
        <section class="section-group">
          <div class="section-heading">
            <span class="section-heading-left ok">Automatically Deduced &amp; Verified (${verified.length})</span>
            <span class="section-note">Click any row to view proof or edit</span>
          </div>
          <div class="verified-stack">
            ${verified.map(renderVerifiedRow).join("")}
          </div>
        </section>
      `;
    }

    container.innerHTML = html;
  } else {
    const sections = [...new Set(filtered.map((it) => `${it.blockName} · ${it.segmentName}`))];
    container.innerHTML = sections
      .map((secLabel) => {
        const secItems = filtered.filter((it) => `${it.blockName} · ${it.segmentName}` === secLabel);
        return `
          <section class="section-group">
            <div class="section-heading">
              <span class="section-heading-left">${esc(secLabel)}</span>
            </div>
            ${secItems
              .map((it) => {
                const st = getEffectiveStatus(it);
                if (st === "contradiction") return renderConflictCard(it);
                if (st === "missing") return renderMissingCard(it);
                return `<div class="verified-stack">${renderVerifiedRow(it)}</div>`;
              })
              .join("")}
          </section>
        `;
      })
      .join("");
  }

  bindChecklistEvents(container);
}

function renderConfidencePill() {
  return "";
}

function renderCalibrationDetails(item) {
  if (!item.groundingChecks && !item.evidence?.verification) return "";
  const chips = [];
  const quoteVerif = item.evidence?.verification || null;
  if (quoteVerif?.verified === true || (!quoteVerif && item.groundingChecks?.quoteGrounded === true)) {
    chips.push(`<span class="cal-tag ok">✓ Verified quote</span>`);
  } else if (quoteVerif?.verified === false || (!quoteVerif && item.groundingChecks?.quoteGrounded === false)) {
    const detailText = quoteVerif?.details || item.groundingChecks?.quoteDetails || "Unverified quote";
    chips.push(`<span class="cal-tag warn" title="${esc(detailText)}">⚠ Unverified (${esc(quoteVerif?.reason || "check")})</span>`);
  }
  if (Array.isArray(item.groundingChecks?.notes)) {
    for (const n of item.groundingChecks.notes) {
      if (/\b(decision-?1|calibrat\w*|confiden\w*)\b/i.test(String(n || ""))) continue;
      chips.push(`<span class="cal-tag warn">${esc(n)}</span>`);
    }
  }
  if (chips.length === 0) return "";
  return `<div class="cal-strip"><div class="cal-tags">${chips.join("")}</div></div>`;
}

// --- RED: Contradiction Card ---
function renderConflictCard(item) {
  const proofPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
  const photoChoice = item.photoValue || item.recommendedValue || "Yes";
  const spokenChoice = item.spokenValue || "No";

  return `
    <article class="card-conflict" data-item-id="${esc(item.id)}">
      <div class="card-head">
        <div>
          <div class="card-title-row">
            <span class="card-title">${esc(item.title)}</span>
            <span class="badge red">⚡ Contradiction</span>
            ${renderConfidencePill(item)}
            <span class="badge neutral">${esc(item.segmentName)}</span>
          </div>
        </div>
      </div>

      <div class="compare-grid">
        <div class="compare-box">
          <div class="compare-kicker">🎙 Transcript says</div>
          <div class="compare-answer">${esc(spokenChoice)}</div>
          <div class="compare-reason">${esc(item.spokenReason || item.evidenceQuote || "Claimed during conversation.")}</div>
        </div>

        <div class="compare-box photo-side">
          <div class="compare-kicker">📷 Site photo shows</div>
          <div class="compare-answer">${esc(photoChoice)}</div>
          <div class="compare-photo-row">
            ${
              proofPhoto
                ? `<img class="mini-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />`
                : ""
            }
            <div class="compare-reason">${esc(item.photoReason || item.visualNote || "Visual inspection contradicts transcript.")}</div>
          </div>
        </div>
      </div>

      <div class="action-row">
        <button type="button" class="btn-primary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(photoChoice)}" ${state.signed ? "disabled" : ""}>
          ✓ Use Photo (${esc(photoChoice)})
        </button>
        <button type="button" class="btn-secondary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(spokenChoice)}" ${state.signed ? "disabled" : ""}>
          Keep Transcript (${esc(spokenChoice)})
        </button>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
          Mark N/A
        </button>
      </div>
    </article>
  `;
}

// --- AMBER: Missing Card ---
function renderMissingCard(item) {
  let controlHtml = "";

  if (item.type === "Freetext") {
    controlHtml = `
      <div class="inline-input-row">
        <input
          type="text"
          class="clean-input"
          data-missing-input="${esc(item.id)}"
          placeholder="${esc(item.description || "Type answer here…")}"
          value="${esc(item.value)}"
          ${state.signed ? "disabled" : ""}
        />
        <button type="button" class="btn-primary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Save</button>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>N/A</button>
      </div>
    `;
  } else if (item.type === "Radio") {
    controlHtml = `
      <div class="pill-choices">
        ${item.options
          .map(
            (opt) => `
            <button type="button" class="choice-pill" data-pick-radio="${esc(item.id)}" data-opt="${esc(opt)}" ${state.signed ? "disabled" : ""}>
              ${esc(opt)}
            </button>
          `
          )
          .join("")}
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Mark N/A</button>
      </div>
    `;
  } else if (item.type === "Image") {
    controlHtml = `
      <div class="action-row">
        <label class="btn-primary-clean upload-label">
          + Upload Photo
          <input type="file" accept="image/*" hidden data-slot-upload="${esc(item.id)}" ${state.signed ? "disabled" : ""} />
        </label>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
          Mark N/A
        </button>
      </div>
    `;
  } else if (item.type === "Checkbox") {
    controlHtml = `
      <div class="pill-choices">
        ${item.options
          .map(
            (opt) => `
            <button type="button" class="choice-pill" data-toggle-check="${esc(item.id)}" data-opt="${esc(opt)}" ${state.signed ? "disabled" : ""}>
              ${esc(opt)}
            </button>
          `
          )
          .join("")}
      </div>
    `;
  }

  return `
    <article class="card-missing" data-item-id="${esc(item.id)}">
      <div class="card-head">
        <div class="card-title-row">
          <span class="card-title">${esc(item.title)}</span>
          <span class="badge amber">○ Missing${item.required ? " · Required" : " · Optional"}</span>
          <span class="badge neutral">${esc(item.segmentName)}</span>
        </div>
      </div>
      <p class="missing-hint">${esc(item.missingHint)}</p>
      ${controlHtml}
    </article>
  `;
}

// --- GREEN: Calm 1-Line Auto-Filled Row ---
function renderVerifiedRow(item) {
  const isExpanded = state.expandedIds.has(item.id);
  const firstPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
  const valText = getDisplayValue(item);

  let drawerHtml = "";
  if (isExpanded) {
    let editorHtml = "";
    if (item.type === "Radio") {
      editorHtml = `
        <div class="pill-choices">
          ${item.options
            .map(
              (opt) => `
              <button
                type="button"
                class="choice-pill ${!item.na && item.value === opt ? "selected" : ""}"
                data-pick-radio="${esc(item.id)}"
                data-opt="${esc(opt)}"
                ${state.signed ? "disabled" : ""}
              >${esc(opt)}</button>
            `
            )
            .join("")}
        </div>
      `;
    } else if (item.type === "Checkbox") {
      editorHtml = `
        <div class="pill-choices">
          ${item.options
            .map(
              (opt) => `
              <button
                type="button"
                class="choice-pill ${!item.na && item.values.includes(opt) ? "selected" : ""}"
                data-toggle-check="${esc(item.id)}"
                data-opt="${esc(opt)}"
                ${state.signed ? "disabled" : ""}
              >${esc(opt)}</button>
            `
            )
            .join("")}
        </div>
      `;
    } else if (item.type === "Freetext") {
      editorHtml = `
        <div class="inline-input-row">
          <input
            type="text"
            class="clean-input"
            data-missing-input="${esc(item.id)}"
            value="${esc(item.value)}"
            ${state.signed ? "disabled" : ""}
          />
          <button type="button" class="btn-secondary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Update</button>
        </div>
      `;
    } else if (item.type === "Image" && firstPhoto) {
      editorHtml = `
        <div class="compare-photo-row">
          <img class="mini-thumb" style="width:96px;height:72px" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="${esc(firstPhoto.title)}" data-zoom-id="${esc(firstPhoto.id)}" />
          <div style="font-size:12.5px;color:var(--ink-2)">
            <strong>${esc(firstPhoto.title)}</strong><br/>
            Click thumbnail to inspect full resolution.
          </div>
        </div>
      `;
    }

    const proofParts = [];
    if (item.evidenceQuote) proofParts.push(`<div><strong>Transcript:</strong> ${esc(item.evidenceQuote)}</div>`);
    if (item.visualNote) proofParts.push(`<div><strong>Photo check:</strong> ${esc(item.visualNote)}</div>`);
    if (proofParts.length === 0) proofParts.push(`<div><strong>Status:</strong> Confirmed by consultant.</div>`);

    drawerHtml = `
      <div class="verified-drawer">
        <div class="proof-strip">
          ${
            firstPhoto && item.type !== "Image"
              ? `<img class="mini-thumb" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="${esc(firstPhoto.title)}" data-zoom-id="${esc(firstPhoto.id)}" />`
              : ""
          }
          <div>${proofParts.join("")}</div>
        </div>
        ${renderCalibrationDetails(item)}
        ${editorHtml}
      </div>
    `;
  }

  return `
    <div class="verified-row ${isExpanded ? "expanded" : ""}">
      <button type="button" class="verified-summary" data-toggle-expand="${esc(item.id)}">
        <span class="check-circle">✓</span>
        <span class="row-label">${esc(item.title)}</span>
        <span class="row-value-pill ${item.na ? "is-na" : ""}">
          ${
            item.type === "Image" && firstPhoto && !item.na
              ? `<img class="row-mini-photo" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="" />`
              : ""
          }
          <span>${esc(valText)}</span>
        </span>
        ${renderConfidencePill(item)}
        <span class="source-chip">${esc(getSourceLabel(item))}</span>
        <span class="row-chevron">▾</span>
      </button>
      ${drawerHtml}
    </div>
  `;
}

// =========================================================
// HIERARCHY VARIANT: Official Blocks -> Segments -> Items -> Detail
// =========================================================
function buildHierarchyTree() {
  const blocksMap = new Map();
  for (const item of getVisibleItems()) {
    const bId = item.blockId || "blk-general";
    if (!blocksMap.has(bId)) {
      blocksMap.set(bId, {
        id: bId,
        name: item.blockName || "Checklist",
        color: item.blockColor || "#1C71EF",
        segmentsMap: new Map(),
      });
    }
    const blk = blocksMap.get(bId);
    const sId = item.segmentId || "seg-general";
    if (!blk.segmentsMap.has(sId)) {
      blk.segmentsMap.set(sId, {
        id: sId,
        name: item.segmentName || "Items",
        items: [],
      });
    }
    blk.segmentsMap.get(sId).items.push(item);
  }

  return [...blocksMap.values()].map((b) => {
    const segments = [...b.segmentsMap.values()].map((s) => ({
      ...s,
      stats: summarizeItems(s.items),
    }));
    const allItems = segments.flatMap((s) => s.items);
    return {
      id: b.id,
      name: b.name,
      color: b.color,
      segments,
      stats: summarizeItems(allItems),
    };
  });
}

function summarizeItems(items) {
  let verified = 0;
  let contradictions = 0;
  let missing = 0;
  for (const it of items) {
    const st = getEffectiveStatus(it);
    if (st === "contradiction") contradictions += 1;
    else if (st === "missing") missing += 1;
    else verified += 1;
  }
  return { total: items.length, verified, contradictions, missing };
}

function renderStatusPills(stats) {
  const out = [];
  if (stats.contradictions > 0) {
    out.push(`<span class="badge red">⚡ ${stats.contradictions} contradiction${stats.contradictions > 1 ? "s" : ""}</span>`);
  }
  if (stats.missing > 0) {
    out.push(`<span class="badge amber">○ ${stats.missing} missing</span>`);
  }
  if (stats.contradictions === 0 && stats.missing === 0) {
    out.push(`<span class="badge green">✓ Complete</span>`);
  }
  return out.join("");
}

function renderHierarchyView(container) {
  const visible = getVisibleItems();
  const blocks = buildHierarchyTree();

  // LEVEL 4: ITEM DETAIL
  if (state.hierItemId) {
    const item = visible.find((it) => it.id === state.hierItemId);
    if (item) {
      const blk = blocks.find((b) => b.id === item.blockId);
      const seg = blk?.segments.find((s) => s.id === item.segmentId);
      const idx = visible.findIndex((it) => it.id === item.id);
      const prevItem = idx > 0 ? visible[idx - 1] : null;
      const nextItem = idx < visible.length - 1 ? visible[idx + 1] : null;
      const st = getEffectiveStatus(item);
      const stateCls = st === "contradiction" ? "is-conflict" : st === "missing" ? "is-missing" : "is-ok";
      const stateBadge =
        st === "contradiction"
          ? `<span class="badge red">⚡ Contradiction</span>`
          : st === "missing"
            ? `<span class="badge amber">○ Missing${item.required ? " · Required" : " · Optional"}</span>`
            : `<span class="badge green">✓ ${item.na ? "Marked N/A" : getSourceLabel(item)}</span>`;

      const navBar = `
        <div class="hier-nav-bar">
          <div class="hier-nav-left">
            <button type="button" class="btn-back-hier" data-hier-back="segment">← Back to ${esc(blk?.name || "Block")}</button>
            <nav class="hier-breadcrumbs" aria-label="Checklist location">
              <button type="button" class="bc-link" data-hier-back="blocks">All Blocks</button>
              <span class="bc-chevron">›</span>
              <button type="button" class="bc-link" data-hier-back="segment">${esc(blk?.name || "")}</button>
              <span class="bc-chevron">›</span>
              <button type="button" class="bc-link" data-hier-back="segment">${esc(seg?.name || "")}</button>
              <span class="bc-chevron">›</span>
              <span class="bc-here">${esc(item.title)}</span>
            </nav>
          </div>
          <div class="hier-pager">
            <button type="button" class="hier-pager-btn" data-hier-open-item="${esc(prevItem?.id || "")}" ${prevItem ? "" : "disabled"}>‹ Prev</button>
            <button type="button" class="hier-pager-btn" data-hier-open-item="${esc(nextItem?.id || "")}" ${nextItem ? "" : "disabled"}>Next ›</button>
          </div>
        </div>
      `;

      let optionsHtml = "";
      if (item.type === "Radio") {
        optionsHtml = `
          <div class="pill-choices">
            ${item.options
              .map((opt) => {
                const isSel = !item.na && item.value === opt && st !== "contradiction";
                return `
                  <button
                    type="button"
                    class="choice-pill ${isSel ? "selected" : ""}"
                    data-pick-radio="${esc(item.id)}"
                    data-opt="${esc(opt)}"
                    ${state.signed ? "disabled" : ""}
                  >${esc(opt)}</button>
                `;
              })
              .join("")}
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      } else if (item.type === "Checkbox") {
        optionsHtml = `
          <div class="pill-choices">
            ${item.options
              .map(
                (opt) => `
                <button
                  type="button"
                  class="choice-pill ${!item.na && item.values.includes(opt) ? "selected" : ""}"
                  data-toggle-check="${esc(item.id)}"
                  data-opt="${esc(opt)}"
                  ${state.signed ? "disabled" : ""}
                >${esc(opt)}</button>
              `
              )
              .join("")}
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      } else if (item.type === "Freetext") {
        optionsHtml = `
          <div class="inline-input-row">
            <input
              type="text"
              class="clean-input"
              data-missing-input="${esc(item.id)}"
              placeholder="${esc(item.description || "Enter answer…")}"
              value="${esc(item.value)}"
              ${state.signed ? "disabled" : ""}
            />
            <button type="button" class="btn-primary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Save</button>
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>N/A</button>
          </div>
        `;
      } else if (item.type === "Image") {
        const attached = item.matchedPhotoIds.map(getPhotoById).filter(Boolean);
        optionsHtml = `
          <div class="action-row">
            <label class="btn-primary-clean upload-label">
              + ${attached.length ? "Add / Replace Photo" : "Upload Photo"}
              <input type="file" accept="image/*" hidden data-slot-upload="${esc(item.id)}" ${state.signed ? "disabled" : ""} />
            </label>
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      }

      const proofPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
      let evidenceHtml = "";
      if (st === "contradiction") {
        const photoChoice = item.photoValue || item.recommendedValue || "Yes";
        const spokenChoice = item.spokenValue || "No";
        evidenceHtml = `
          <div class="compare-grid">
            <div class="compare-box">
              <div class="compare-kicker">🎙 Transcript says</div>
              <div class="compare-answer">${esc(spokenChoice)}</div>
              <div class="compare-reason">${esc(item.spokenReason || item.evidenceQuote || "Claimed in transcript.")}</div>
            </div>
            <div class="compare-box photo-side">
              <div class="compare-kicker">📷 Site photo shows</div>
              <div class="compare-answer">${esc(photoChoice)}</div>
              <div class="compare-photo-row">
                ${
                  proofPhoto
                    ? `<img class="mini-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />`
                    : ""
                }
                <div class="compare-reason">${esc(item.photoReason || item.visualNote || "Contradicted by site photo.")}</div>
              </div>
            </div>
          </div>
          <div class="action-row">
            <button type="button" class="btn-primary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(photoChoice)}" ${state.signed ? "disabled" : ""}>
              ✓ Use Photo (${esc(photoChoice)})
            </button>
            <button type="button" class="btn-secondary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(spokenChoice)}" ${state.signed ? "disabled" : ""}>
              Keep Transcript (${esc(spokenChoice)})
            </button>
          </div>
        `;
      } else {
        const evidenceParts = [];
        if (item.evidenceQuote) {
          evidenceParts.push(`
            <div class="evidence-quote">
              <div class="evidence-quote-label">🎙 Transcript excerpt</div>
              ${esc(item.evidenceQuote)}
            </div>
          `);
        }
        if (proofPhoto) {
          evidenceParts.push(`
            <div class="evidence-photo-card">
              <img class="evidence-photo-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />
              <div class="evidence-photo-text">
                <strong>📷 ${esc(proofPhoto.title)}</strong>
                ${esc(item.visualNote || "Matched site photo (click to zoom).")}
              </div>
            </div>
          `);
        } else if (item.visualNote) {
          evidenceParts.push(`
            <div class="evidence-quote">
              <div class="evidence-quote-label">📷 Visual observation</div>
              ${esc(item.visualNote)}
            </div>
          `);
        }
        if (evidenceParts.length === 0) {
          evidenceParts.push(
            st === "missing"
              ? `<div style="font-size:13px;color:var(--amber)"><strong>No evidence found yet.</strong> ${esc(item.missingHint)}</div>`
              : `<div style="font-size:13px;color:var(--ink-2)">Confirmed directly by consultant.</div>`
          );
        }
        evidenceHtml = `<div class="evidence-box">${evidenceParts.join("")}</div>`;
      }

      container.innerHTML = `
        ${navBar}
        <article class="hier-detail-card ${stateCls}">
          <div class="detail-question-block">
            <div class="detail-badges">
              ${stateBadge}
              <span class="badge neutral">${esc(blk?.name || "")} · ${esc(seg?.name || "")}</span>
            </div>
            <h2 class="detail-question">${esc(item.title)}</h2>
            ${item.description ? `<p class="detail-desc">${esc(item.description)}</p>` : ""}
          </div>

          <div class="detail-section">
            <div class="detail-section-label">Answer / Options</div>
            ${optionsHtml}
          </div>

          <div class="detail-section">
            <div class="detail-section-label">Evidence (Transcript &amp; Photo)</div>
            ${evidenceHtml}
          </div>
        </article>
      `;

      bindChecklistEvents(container);
      bindHierarchyNavEvents(container);
      return;
    }
    state.hierItemId = null;
  }

  // LEVEL 2 & 3: SEGMENTS OF A BLOCK
  if (state.hierBlockId) {
    const blk = blocks.find((b) => b.id === state.hierBlockId);
    if (blk) {
      const navBar = `
        <div class="hier-nav-bar">
          <div class="hier-nav-left">
            <button type="button" class="btn-back-hier" data-hier-back="blocks">← All Blocks</button>
            <nav class="hier-breadcrumbs" aria-label="Checklist location">
              <button type="button" class="bc-link" data-hier-back="blocks">All Blocks</button>
              <span class="bc-chevron">›</span>
              <span class="bc-here">${esc(blk.name)}</span>
            </nav>
          </div>
          <span class="section-note">Click a segment to expand its items</span>
        </div>
      `;

      const segsHtml = blk.segments
        .map((seg) => {
          const isExp = state.hierExpandedSegIds.has(seg.id);
          const itemsHtml = isExp
            ? `
              <div class="hier-item-list">
                ${seg.items
                  .map((it) => {
                    const st = getEffectiveStatus(it);
                    const cls = st === "contradiction" ? "red" : st === "missing" ? "amber" : "green";
                    const icon = st === "contradiction" ? "!" : st === "missing" ? "○" : "✓";
                    const firstPhoto = it.matchedPhotoIds.length ? getPhotoById(it.matchedPhotoIds[0]) : null;
                    const shortVal =
                      st === "contradiction"
                        ? `Photo: ${it.photoValue || "Yes"} vs Spoken: ${it.spokenValue || "No"}`
                        : st === "missing"
                          ? "Missing"
                          : getDisplayValue(it);

                    return `
                      <button type="button" class="hier-item-row" data-hier-open-item="${esc(it.id)}">
                        <span class="status-dot-icon ${cls}">${icon}</span>
                        <span class="hier-item-name">${esc(it.title)}</span>
                        <span class="hier-item-val ${cls}">
                          ${
                            it.type === "Image" && firstPhoto && !it.na
                              ? `<img class="row-mini-photo" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="" />`
                              : ""
                          }
                          <span>${esc(shortVal)}</span>
                        </span>
                        <span class="hier-chevron">›</span>
                      </button>
                    `;
                  })
                  .join("")}
              </div>
            `
            : "";

          return `
            <div class="hier-seg-card ${isExp ? "expanded" : ""}">
              <button type="button" class="hier-seg-head" data-hier-toggle-seg="${esc(seg.id)}">
                <div>
                  <div class="hier-seg-title">${esc(seg.name)}</div>
                  <div class="hier-seg-sub">${seg.stats.verified} of ${seg.stats.total} item${seg.stats.total === 1 ? "" : "s"} ready</div>
                </div>
                <div class="hier-right-cluster">
                  ${renderStatusPills(seg.stats)}
                  <span class="hier-chevron hier-seg-chevron">›</span>
                </div>
              </button>
              ${itemsHtml}
            </div>
          `;
        })
        .join("");

      container.innerHTML = `
        ${navBar}
        <div class="hier-list">${segsHtml}</div>
      `;

      bindHierarchyNavEvents(container);
      return;
    }
    state.hierBlockId = null;
  }

  // LEVEL 1: BLOCKS ONLY
  const blocksHtml = blocks
    .map(
      (blk) => `
      <button type="button" class="hier-block-card" data-hier-open-block="${esc(blk.id)}">
        <div class="hier-block-left">
          <span class="hier-color-bar" style="background:${esc(blk.color)}"></span>
          <div>
            <div class="hier-block-title">${esc(blk.name)}</div>
            <div class="hier-block-meta">
              ${blk.segments.length} segment${blk.segments.length === 1 ? "" : "s"} · ${blk.stats.verified}/${blk.stats.total} items ready
            </div>
          </div>
        </div>
        <div class="hier-right-cluster">
          ${renderStatusPills(blk.stats)}
          <span class="hier-chevron">›</span>
        </div>
      </button>
    `
    )
    .join("");

  container.innerHTML = `
    <div class="hier-nav-bar">
      <div class="hier-nav-left">
        <span class="bc-here">All Active Checklist Blocks</span>
      </div>
      <span class="section-note">Select a block to inspect its segments</span>
    </div>
    <div class="hier-list">${blocksHtml}</div>
  `;

  bindHierarchyNavEvents(container);
}

function bindHierarchyNavEvents(container) {
  container.querySelectorAll("[data-hier-open-block]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.hierBlockId = btn.dataset.hierOpenBlock;
      state.hierItemId = null;
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-toggle-seg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const segId = btn.dataset.hierToggleSeg;
      if (state.hierExpandedSegIds.has(segId)) state.hierExpandedSegIds.delete(segId);
      else state.hierExpandedSegIds.add(segId);
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-open-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.hierOpenItem;
      if (!id) return;
      const item = state.items.find((it) => it.id === id);
      if (!item) return;
      state.hierBlockId = item.blockId;
      state.hierExpandedSegIds.add(item.segmentId);
      state.hierItemId = item.id;
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-back]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.hierBack;
      if (target === "blocks") {
        state.hierBlockId = null;
        state.hierItemId = null;
      } else if (target === "segment") {
        state.hierItemId = null;
      }
      renderChecklistBody();
    });
  });
}

// --- SIGN-OFF FOOTER ---
function renderSignoffCard() {
  const ev = evaluateChecklist();
  const el = $("signoff-card");
  el.className = `signoff-card ${state.signed ? "signed" : ev.canSign ? "ready" : ""}`;

  if (state.signed) {
    el.innerHTML = `
      <div>
        <div class="signoff-kicker">Strict Signature Boundary · Locked</div>
        <div class="signoff-title">h360Offer Checklist Signed &amp; Finalized</div>
        <div class="signoff-sub">Signed on-device by ${esc(state.signedBy)} · ${esc(state.signedAt)}</div>
      </div>
      <div class="action-row">
        <span class="signed-badge">✓ Locked</span>
        <button type="button" class="btn-secondary-clean" id="btn-export-json">Export h360Offer JSON</button>
      </div>
    `;
    $("btn-export-json")?.addEventListener("click", exportChecklistJson);
    return;
  }

  const blockerParts = [];
  if (ev.contradictions > 0) blockerParts.push(`${ev.contradictions} contradiction${ev.contradictions > 1 ? "s" : ""}`);
  if (ev.requiredBlockers - ev.contradictions > 0) {
    const reqMiss = ev.requiredBlockers - ev.contradictions;
    blockerParts.push(`${reqMiss} missing required item${reqMiss > 1 ? "s" : ""}`);
  }

  el.innerHTML = `
    <div>
      <div class="signoff-kicker">Strict Signature Boundary · Never AI-Derived</div>
      <div class="signoff-title">Consultant Sign-Off</div>
      <div class="signoff-sub">
        ${
          ev.canSign
            ? "All required items are verified and conflict-free. Ready to sign on-device."
            : `Resolve ${blockerParts.join(" and ")} above to unlock sign-off.`
        }
      </div>
    </div>
    <div class="action-row">
      <button type="button" class="btn-secondary-clean" id="btn-export-json">Export h360Offer JSON</button>
      <button type="button" class="btn-primary-clean" id="btn-open-sig" ${ev.canSign ? "" : "disabled"}>
        Sign On-Device &amp; Lock
      </button>
    </div>
  `;

  $("btn-open-sig")?.addEventListener("click", openSigModal);
  $("btn-export-json")?.addEventListener("click", exportChecklistJson);
}

// =========================================================
// EVENT BINDING
// =========================================================
function bindChecklistEvents(container) {
  container.querySelectorAll("[data-toggle-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleExpand;
      if (state.expandedIds.has(id)) state.expandedIds.delete(id);
      else state.expandedIds.add(id);
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-resolve-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.resolveItem);
      if (!item) return;
      item.value = btn.dataset.resolveVal;
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      showToast(`Resolved "${item.title}" → ${item.value}`);
      renderAll();
    });
  });

  container.querySelectorAll("[data-pick-radio]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.pickRadio);
      if (!item) return;
      item.value = btn.dataset.opt;
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      showToast(`Saved "${item.title}" → ${item.value}`);
      renderAll();
    });
  });

  container.querySelectorAll("[data-toggle-check]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.toggleCheck);
      if (!item) return;
      const opt = btn.dataset.opt;
      if (item.values.includes(opt)) item.values = item.values.filter((v) => v !== opt);
      else item.values.push(opt);
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      renderAll();
    });
  });

  const commitFreetext = (itemId) => {
    const input = container.querySelector(`[data-missing-input="${CSS.escape(itemId)}"]`);
    const item = state.items.find((it) => it.id === itemId);
    if (!input || !item) return;
    const val = input.value.trim();
    if (!val) {
      showToast("Please enter a value or mark N/A");
      return;
    }
    item.value = val;
    item.status = "auto_filled";
    item.source = "manual";
    item.confidence = 100;
    item.calibrated = true;
    item.calibrationMethod = "consultant confirmed";
    item.na = false;
    showToast(`Saved "${item.title}"`);
    renderAll();
  };

  container.querySelectorAll("[data-save-text]").forEach((btn) => {
    btn.addEventListener("click", () => commitFreetext(btn.dataset.saveText));
  });

  container.querySelectorAll("[data-missing-input]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitFreetext(input.dataset.missingInput);
      }
    });
  });

  container.querySelectorAll("[data-na-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.naItem);
      if (!item) return;
      item.na = true;
      item.status = "auto_filled";
      item.source = "manual";
      showToast(`Marked "${item.title}" as N/A`);
      renderAll();
    });
  });

  container.querySelectorAll("[data-slot-upload]").forEach((input) => {
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const dataUrl = await fileToDataUrl(file);
      const pid = `up-${Date.now()}`;
      state.photos.push({
        id: pid,
        title: file.name,
        dataBase64: dataUrl,
        mimeType: file.type || "image/jpeg",
      });
      const item = state.items.find((it) => it.id === input.dataset.slotUpload);
      if (item) {
        item.matchedPhotoIds = [pid];
        item.status = "auto_filled";
        item.source = "photo";
        item.visualNote = `Uploaded ${file.name}`;
      }
      showToast(`Uploaded "${file.name}"`);
      renderAll();
    });
  });

  container.querySelectorAll("[data-zoom-id]").forEach((img) => {
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      const ph = getPhotoById(img.dataset.zoomId);
      if (ph) openPhotoModal(ph);
    });
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function exportChecklistJson() {
  const payload = {
    type: state.officialTemplate?.type || "h360Offer",
    project: state.projectName,
    signed: state.signed,
    signedBy: state.signedBy,
    signedAt: state.signedAt,
    relevantBlockIds: state.relevantBlockIds || [],
    removedBlocks: state.removedBlocks || [],
    relevantSegmentIds: state.relevantSegmentIds,
    items: getVisibleItems().map((it) => ({
      id: it.id,
      parentItemId: it.parentItemId || it.id,
      partId: it.partId || null,
      blockName: it.officialBlockName || it.blockName,
      segmentName: it.segmentName,
      type: it.type,
      title: it.title,
      status: getEffectiveStatus(it),
      value: it.type === "Checkbox" ? it.values : it.value,
      na: it.na,
      matchedPhotoIds: it.matchedPhotoIds,
      source: it.source,
      confidence: it.confidence,
      calibrated: it.calibrated,
      calibrationMethod: it.calibrationMethod,
      groundingChecks: it.groundingChecks,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `evidently-checklist-${state.scenarioId}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported official h360Offer JSON");
}

// =========================================================
// MODALS (PHOTO LIGHTBOX + ON-DEVICE SIGNATURE)
// =========================================================
function openPhotoModal(photo) {
  $("photo-modal-title").textContent = photo.title || "Site Photo";
  $("photo-modal-sub").textContent = `Photo ID: ${photo.id}`;
  $("photo-modal-img").src = photo.dataBase64 || photo.url;
  $("photo-modal").classList.remove("hidden");
}

$("btn-close-photo").addEventListener("click", () => $("photo-modal").classList.add("hidden"));
$("photo-modal").addEventListener("click", (e) => {
  if (e.target === $("photo-modal")) $("photo-modal").classList.add("hidden");
});

const sigCanvas = $("sig-canvas");
const sigCtx = sigCanvas.getContext("2d");
let drawing = false;

function clearSig() {
  sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  state.sigHasStroke = false;
}

function sigPt(e) {
  const r = sigCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width) * sigCanvas.width,
    y: ((e.clientY - r.top) / r.height) * sigCanvas.height,
  };
}

sigCanvas.addEventListener("pointerdown", (e) => {
  drawing = true;
  state.sigHasStroke = true;
  const p = sigPt(e);
  sigCtx.beginPath();
  sigCtx.moveTo(p.x, p.y);
  sigCtx.lineWidth = 2.6;
  sigCtx.lineCap = "round";
  sigCtx.strokeStyle = "#071B71";
});

sigCanvas.addEventListener("pointermove", (e) => {
  if (!drawing) return;
  const p = sigPt(e);
  sigCtx.lineTo(p.x, p.y);
  sigCtx.stroke();
});

window.addEventListener("pointerup", () => {
  drawing = false;
});

function openSigModal() {
  clearSig();
  $("sig-modal").classList.remove("hidden");
}

function closeSigModal() {
  $("sig-modal").classList.add("hidden");
}

$("btn-clear-sig").addEventListener("click", clearSig);
$("btn-close-sig").addEventListener("click", closeSigModal);
$("btn-cancel-sig").addEventListener("click", closeSigModal);

$("btn-confirm-sig").addEventListener("click", () => {
  const name = $("sig-name").value.trim();
  if (!name) {
    showToast("Enter consultant name");
    return;
  }
  const now = new Date();
  state.signed = true;
  state.signedBy = name;
  state.signedAt = `Today · ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  closeSigModal();
  showToast(`Signed & locked by ${name}`);
  renderAll();
});

// =========================================================
// STATIC CONTROLS & INIT
// =========================================================
$("btn-deduce").addEventListener("click", runLiveGeminiDeduction);

$("btn-add-passage-hint").addEventListener("click", () => {
  const box = $("transcript-input");
  const line = "\n[02:05] Consultant: Measuring the narrowest cellar doorway to the boiler room: 84 cm wide by 196 cm high.";
  if (!box.value.includes("84 cm wide")) {
    box.value = box.value.trim() + line;
    state.transcript = box.value;
    showToast("Added passage measurement to transcript — click Deduce!");
  } else {
    showToast("Passage measurement already in transcript");
  }
});

$("photo-upload-input").addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  for (const file of files) {
    const dataUrl = await fileToDataUrl(file);
    state.photos.push({
      id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: file.name,
      dataBase64: dataUrl,
      mimeType: file.type || "image/jpeg",
    });
  }
  e.target.value = "";
  renderRailPhotos();
  showToast(`Added ${files.length} photo${files.length > 1 ? "s" : ""} — click Deduce!`);
});

$("btn-toggle-inputs").addEventListener("click", () => {
  state.inputsHidden = !state.inputsHidden;
  $("main-layout").classList.toggle("inputs-collapsed", state.inputsHidden);
  $("toggle-inputs-label").textContent = state.inputsHidden ? "Show Inputs" : "Hide Inputs";
});

document.querySelectorAll("[data-variant]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.variant = btn.dataset.variant;
    if (state.variant === "hierarchy") {
      state.hierBlockId = null;
      state.hierItemId = null;
      state.hierExpandedSegIds.clear();
    }
    renderAll();
  });
});

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("photo-modal").classList.contains("hidden")) {
    $("photo-modal").classList.add("hidden");
    return;
  }
  if (!$("sig-modal").classList.contains("hidden")) {
    closeSigModal();
    return;
  }
  if (state.variant === "hierarchy") {
    if (state.hierItemId) {
      state.hierItemId = null;
      renderChecklistBody();
    } else if (state.hierBlockId) {
      state.hierBlockId = null;
      renderChecklistBody();
    }
  }
});

document.querySelectorAll(".vt-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.sortMode = btn.dataset.sort;
    renderHealthHeader();
    renderChecklistBody();
  });
});

// Check live Gemini availability on load
fetch("/api/gradium/status")
  .then((r) => r.json())
  .then((d) => {
    const pill = $("ai-status-pill");
    if (d.geminiConfigured) {
      pill.textContent = "Gemini 4 Live";
      pill.classList.remove("offline");
    } else {
      pill.textContent = "Mock Mode";
      pill.classList.add("offline");
    }
  })
  .catch(() => {
    const pill = $("ai-status-pill");
    pill.textContent = "Mock Mode";
    pill.classList.add("offline");
  });

// Boot: load Reonic's official checklist.example.en.json, then load default scenario
loadOfficialChecklistBrowser()
  .then((tpl) => {
    state.officialTemplate = tpl;
    loadScenario(SCENARIOS[0].id);
  })
  .catch((err) => {
    console.error("[checklist] Failed to load checklist template:", err);
    $("health-headline").textContent = "Could not load checklist";
    $("health-sub").textContent = err.message;
  });
