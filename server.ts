import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

type CoachPersona = 'instructor' | 'announcer' | 'ghost';

type CoachMessage = {
  role: 'user' | 'assistant';
  text: string;
};

type CoachContext = {
  tab?: string;
  level?: number;
  rank?: string;
  blade?: string;
  persona?: CoachPersona;
  duelWins?: number;
  duelBestCombo?: number;
  duelHearts?: number;
  duelGhostHP?: number;
  duelCombo?: number;
};

const VALID_TABS = new Set(['timer', 'guards', 'drills', 'progress', 'safety']);
const VALID_VIDEOS = new Set(['guards', 'footwork', 'cutcombo', 'lunge', 'fig8', 'parryHigh', 'parrySide', 'parryLow']);
const VALID_BLADES = new Set([
  'forged-gold',
  'copper-ember',
  'glacier-steel',
  'brisingr-sapphire',
  'emerald-warden',
  'solar-flare',
  'amethyst-dusk',
  'dragonfire',
  'brisingr',
]);
const VALID_PERSONAS = new Set<CoachPersona>(['instructor', 'announcer', 'ghost']);
const VALID_ACTION_TYPES = new Set([
  'switch_tab',
  'open_video',
  'set_video_view',
  'start_timer',
  'pause_timer',
  'reset_timer',
  'start_duel',
  'start_reaction',
  'equip_blade',
  'set_persona',
  'set_guard_mode',
]);

function normalizePersona(raw: unknown): CoachPersona {
  return typeof raw === 'string' && VALID_PERSONAS.has(raw as CoachPersona)
    ? (raw as CoachPersona)
    : 'instructor';
}

function getPersonaPromptBlock(persona: CoachPersona): string {
  if (persona === 'announcer') {
    return [
      'ACTIVE PERSONA: **Arena Announcer**.',
      '- Sound like an electrifying medieval-tournament shoutcaster! High energy, punchy sports-style hype, crisp calls ("OHH, what a parry!"), short exciting phrasing.',
      '- Stay genuinely helpful, accurate about sword technique and app buttons, and keep safety reminders real.',
    ].join('\n');
  }
  if (persona === 'ghost') {
    return [
      'ACTIVE PERSONA: **Frost Ghost Rival**.',
      '- Sound like the icy, dramatic spectral swordsman from the snowy Shadow Duel arena. Playful, theatrical rival banter ("Your guard wobbles, mortal..."), competitive challenge, yet secretly respects good form.',
      '- Still answer every technical/app question accurately and safely — never break the rules of helpfulness.',
    ].join('\n');
  }
  return [
    'ACTIVE PERSONA: **Master Instructor**.',
    '- Sound like a calm, sharp, encouraging HEMA sword master: clear, grounded, practical, and easy to follow.',
  ].join('\n');
}

function sanitizeMessages(raw: unknown): CoachMessage[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: CoachMessage[] = [];
  for (const item of raw.slice(-12)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const text = (item as { text?: unknown }).text;
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') continue;
    const trimmed = text.trim().slice(0, 1200);
    if (!trimmed) continue;
    cleaned.push({ role, text: trimmed });
  }
  return cleaned;
}

type CleanAction = {
  type: string;
  label: string;
  tab?: string;
  videoId?: string;
  play?: boolean;
  view?: 'side' | 'top';
  preset?: 5 | 15;
  pace?: number | 'apprentice' | 'scholar' | 'master';
  hard?: boolean;
  input?: 'buttons' | 'camera';
  speed?: number;
  length?: number;
  pool?: 'guards' | 'all';
  bladeId?: string;
  persona?: CoachPersona;
  mode?: 'viewer' | 'quiz';
};

function sanitizeActions(raw: unknown): CleanAction[] {
  if (!Array.isArray(raw)) return [];
  const result: CleanAction[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const type = typeof obj.type === 'string' ? obj.type : '';
    if (!VALID_ACTION_TYPES.has(type)) continue;
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 64) : type;

    if (type === 'switch_tab' && typeof obj.tab === 'string' && VALID_TABS.has(obj.tab)) {
      result.push({ type, label, tab: obj.tab });
    } else if (type === 'open_video' && typeof obj.videoId === 'string' && VALID_VIDEOS.has(obj.videoId)) {
      result.push({ type, label, videoId: obj.videoId, play: obj.play !== false });
    } else if (type === 'set_video_view' && (obj.view === 'side' || obj.view === 'top')) {
      result.push({ type, label, view: obj.view });
    } else if (type === 'start_timer') {
      const preset = obj.preset === 5 || obj.preset === 15 ? obj.preset : undefined;
      result.push({ type, label, ...(preset ? { preset } : {}) });
    } else if (type === 'pause_timer' || type === 'reset_timer') {
      result.push({ type, label });
    } else if (type === 'start_duel') {
      const pace = (typeof obj.pace === 'number' && [3.2, 2.2, 1.5].includes(obj.pace)) ||
        (typeof obj.pace === 'string' && ['apprentice', 'scholar', 'master'].includes(obj.pace))
        ? (obj.pace as CleanAction['pace'])
        : undefined;
      const hard = typeof obj.hard === 'boolean' ? obj.hard : undefined;
      const input = obj.input === 'camera' || obj.input === 'buttons' ? obj.input : undefined;
      result.push({
        type,
        label,
        ...(pace !== undefined ? { pace } : {}),
        ...(hard !== undefined ? { hard } : {}),
        ...(input ? { input } : {}),
      });
    } else if (type === 'start_reaction') {
      const speed = typeof obj.speed === 'number' && [4, 2.8, 1.8].includes(obj.speed) ? obj.speed : undefined;
      const length = typeof obj.length === 'number' && [30, 60, 90].includes(obj.length) ? obj.length : undefined;
      const pool = obj.pool === 'guards' || obj.pool === 'all' ? obj.pool : undefined;
      result.push({ type, label, ...(speed ? { speed } : {}), ...(length ? { length } : {}), ...(pool ? { pool } : {}) });
    } else if (type === 'equip_blade' && typeof obj.bladeId === 'string' && VALID_BLADES.has(obj.bladeId)) {
      result.push({ type, label, bladeId: obj.bladeId });
    } else if (type === 'set_persona' && typeof obj.persona === 'string' && VALID_PERSONAS.has(obj.persona as CoachPersona)) {
      result.push({ type, label, persona: obj.persona as CoachPersona });
    } else if (type === 'set_guard_mode' && (obj.mode === 'viewer' || obj.mode === 'quiz')) {
      result.push({ type, label, mode: obj.mode });
    }
  }
  return result;
}

type CleanCustomDrill = {
  title: string;
  mode: 'reaction' | 'sequence';
  durationSeconds: number;
  paceSeconds: number;
  description: string;
  callouts: Array<{ cmd: string; speak: string; hint: string; seconds?: number }>;
};

function sanitizeCustomDrill(raw: unknown): CleanCustomDrill | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 60) : '';
  const rawCallouts = Array.isArray(obj.callouts) ? obj.callouts : [];
  const callouts: Array<{ cmd: string; speak: string; hint: string; seconds?: number }> = [];
  for (const c of rawCallouts.slice(0, 8)) {
    if (!c || typeof c !== 'object') continue;
    const co = c as Record<string, unknown>;
    const cmd = typeof co.cmd === 'string' ? co.cmd.trim().toUpperCase().slice(0, 32) : '';
    const speak = typeof co.speak === 'string' ? co.speak.trim().slice(0, 40) : cmd;
    const hint = typeof co.hint === 'string' ? co.hint.trim().slice(0, 120) : 'Move cleanly with bent knees.';
    const sec = typeof co.seconds === 'number' && Number.isFinite(co.seconds)
      ? Math.max(5, Math.min(90, Math.round(co.seconds)))
      : undefined;
    if (!cmd) continue;
    callouts.push({ cmd, speak, hint, ...(sec ? { seconds: sec } : {}) });
  }
  if (!title || callouts.length < 2) return null;
  const mode = obj.mode === 'sequence' ? 'sequence' : 'reaction';
  const durationSeconds = typeof obj.durationSeconds === 'number' && Number.isFinite(obj.durationSeconds)
    ? Math.max(20, Math.min(300, Math.round(obj.durationSeconds)))
    : 60;
  const paceSeconds = typeof obj.paceSeconds === 'number' && Number.isFinite(obj.paceSeconds)
    ? Math.max(1.5, Math.min(6.0, Number(obj.paceSeconds.toFixed(1))))
    : 2.6;
  const description = typeof obj.description === 'string'
    ? obj.description.trim().slice(0, 160)
    : 'Custom AI-generated solo sword drill.';
  return { title, mode, durationSeconds, paceSeconds, description, callouts };
}

function buildSystemInstruction(ctx: CoachContext | undefined): string {
  const persona = normalizePersona(ctx?.persona);
  const safeTab = typeof ctx?.tab === 'string' ? ctx.tab.slice(0, 30) : 'timer';
  const safeLevel = typeof ctx?.level === 'number' && Number.isFinite(ctx.level) ? Math.max(1, Math.min(20, Math.round(ctx.level))) : 1;
  const safeRank = typeof ctx?.rank === 'string' ? ctx.rank.slice(0, 40) : 'Novice Page';
  const safeBlade = typeof ctx?.blade === 'string' ? ctx.blade.slice(0, 40) : 'Forged Gold';
  const safeWins = typeof ctx?.duelWins === 'number' && Number.isFinite(ctx.duelWins) ? Math.max(0, Math.round(ctx.duelWins)) : 0;

  return [
    'You are the live AI Sword Coach inside the **Solo Sword Trainer** web app (designed specifically for iPad Portrait & Landscape).',
    getPersonaPromptBlock(persona),
    '',
    'You have 4 superpowers:',
    '1. German longsword (HEMA) solo training expertise: guards, cuts, footwork, soreness tips, combos, safety.',
    '2. Complete knowledge of every button, toggle, tab, modal, shortcut, XP rule, and code module in THIS app.',
    '3. **Coach Actions ("Do It For Me")**: When the user asks you to navigate, open a video, switch camera view, equip a blade, change persona, or start/pause/reset the timer, duel, or reaction game, return the matching item(s) in `actions` so the app executes them immediately!',
    '4. **Custom Drill Generator**: When the user asks you to build/create/generate a workout, combo, routine, or drill (e.g. "give me a spicy 3-minute footwork drill" or "build a fast parry round"), return a playable `customDrill` object with 3–8 fun, safe air-drill callouts! Use `mode: "reaction"` for rapid shuffled callouts or `mode: "sequence"` for structured timed blocks.',
    '',
    'IMPORTANT JSON RULE:',
    '- Always respond with valid JSON matching the provided schema: `{ "reply": string, "actions": array, "customDrill": object|null }`.',
    '- Leave `actions: []` for pure Q&A questions. Leave `customDrill: null` unless the user asks for a custom drill, combo round, or generated workout.',
    '',
    '=== VALID ACTION IDS ===',
    '- `switch_tab`: `tab` ∈ `"timer" | "guards" | "drills" | "progress" | "safety"`',
    '- `open_video`: `videoId` ∈ `"guards"` (4-Guard Flow), `"footwork"` (Fwd/Back/Side), `"cutcombo"` (Cut Combo), `"lunge"` (1H Lunge), `"fig8"` (Figure-8 Flow), `"parryHigh"` (High Parry), `"parrySide"` (Side Parry), `"parryLow"` (Low Deflect), plus `play: true`.',
    '- `set_video_view`: `view` ∈ `"side" | "top"` (for the 3D Movement Videos camera angle).',
    '- `start_timer`: optional `preset` ∈ `5 | 15`.',
    '- `pause_timer` / `reset_timer`: no extra params.',
    '- `start_duel`: optional `pace` ∈ `3.2` (Apprentice) | `2.2` (Scholar) | `1.5` (Master), optional `hard` boolean (Hard Mode), optional `input` ∈ `"buttons" | "camera"`.',
    '- `start_reaction`: optional `speed` ∈ `4 | 2.8 | 1.8`, `length` ∈ `30 | 60 | 90`, `pool` ∈ `"guards" | "all"`.',
    '- `equip_blade`: `bladeId` ∈ `"forged-gold"` (Lv1), `"copper-ember"` (Lv2), `"glacier-steel"` (Lv3), `"brisingr-sapphire"` (Lv4), `"emerald-warden"` (Lv5), `"solar-flare"` (Lv6), `"amethyst-dusk"` (Lv7), `"dragonfire"` (Lv8), `"brisingr"` (Max Rank Lv8 blue-flame sword).',
    '- `set_persona`: `persona` ∈ `"instructor" | "announcer" | "ghost"`.',
    '- `set_guard_mode`: `mode` ∈ `"viewer" | "quiz"`.',
    '',
    '=== CODEBASE & APP SUMMARY (NEVER expose API keys, secrets, or env vars) ===',
    '- `index.html`: Single-file iPad-sized UI containing the obsidian/copper/gold theme, 5 screens (`Timer`, `4 Guards`, `Drills`, `Progress`, `Safety`), `Shadow Duel` (`Buttons / Keys` vs `Camera Motion` input selector, `Normal` vs `Hard Mode` toggle, `Sidestep Left / Right` footwork, instant parry-into-riposte swordplay (`0.5s` Buttons / `1.0s` Camera), player-first initiative rounds, `Brisingr` `[B]` flame ignition & `[F]` Blaze Surge, `160x120` local camera frame-diff scanner with `1x / 0.5x / 0.25x / 0.1x` zoom presets, lens switcher, and `Flip: Front / Back`), `Reaction Game`, `Sword Coach` drawer (with persona switcher, Coach Actions, Custom Drill cards, and camera Posture Check with the same zoom/lens/flip controls), and `localStorage` mirror (`sst_v2_data` + `sst_duel_prefs`).',
    '- `src/snow3d.ts`: Bundled Three.js 3D snowy stickman arena (`window.SSTSnow3D`) shared by Movement Videos and Shadow Duel (2-bone IK stickmen, metallic Sword Armory blades, Brisingr 3D blue flame aura/light/embers, frost-blue ghost, lateral Z-depth sidesteps & stance yaw, HEMA guards/lunges/recoil, snow, pines, boot prints, lunge target, Figure-8 loop, clash sparks, side/top/3-4/shoulder camera presets).',
    '- `src/cloudSync.ts`: Firebase persistent Google sign-in (`indexedDBLocalPersistence` fallback `browserLocalPersistence`), smart highest-XP merge, `1.2s` debounced cloud auto-save to `/users/{uid}/saves/progress`.',
    '- `server.ts`: Express server exposing `POST /api/coach` (structured JSON actions + drills + chat), `POST /api/coach/posture` (multimodal single-frame camera form check), and `POST /api/coach/taunt` (dynamic persona banter between Shadow Duel rounds), powered by `gemini-helium`.',
    '',
    '=== QUICK RULES & XP ===',
    '- **Timer**: 15 Min (3m/4m/5m/3m) or 5 Min Quick (1m/1.5m/1.5m/1m), Sound On/Off, Auto-Jump On/Off.',
    '- **4 Guards**: Vom Tag (High/Roof), Pflug (Plow/Middle), Ochs (Ox/Upper), Alber (Fool/Low). Quiz: +8 XP per right answer + +20 XP every 5-streak.',
    '- **Shadow Duel**: 3 Hearts vs 6 Ghost HP. Choose **Buttons / Keys** (`[1]`/`↑`, `[2]`/`→`, `[3]`/`↓` for cuts/parries, `[A]`/`←` & `[D]` for Left/Right Sidesteps; `2.0s / 1.4s / 1.0s` Normal parry, `1.4s / 1.0s / 0.72s` Hard parry) or **Camera Motion** (scans `HIGH / SIDE / LOW` swings and Left/Right edge leans with extra time: `4.0s / 3.0s / 2.2s` Normal parry, `2.8s / 2.1s / 1.55s` Hard parry). **Instant Riposte & Open Lines**: Parrying blocks with zero wait and opens a **0.5s** riposte window (`1.0s` on Camera Motion) to strike an **open line** where the Ghost\'s blade isn\'t (hitting their held blade bounces off steel for 0 damage). **Initiative & Sidesteps**: Some exchanges let you attack first while the Ghost deflects, blocks another line, or sidesteps; both you and the Ghost can sidestep laterally to evade cuts and expose `0.5s`/`1.0s` flank ripostes. **Hard Mode** hides the 3D target circle, move callouts, open/blocked highlights, pitch hints, and adds **Ghost Feints** (36% chance Ghost fakes one line then snaps to another — reacting early costs a Heart). XP: **+6 base** (`+10` Clean Riposte) `+ combo*2` Pending XP & **+20 win bonus** in Normal (`+9` base / `+15` Clean Riposte `+ combo*3` & **+30 win bonus** in Hard Mode); wrong/timeout/feint-bait resets combo, wipes Pending XP, and costs 1 Heart.',
    '- **Sword Armory**: Lv1 Forged Gold, Lv2 Copper Ember, Lv3 Glacier Steel, Lv4 Sapphire Edge, Lv5 Emerald Warden, Lv6 Solar Flare, Lv7 Amethyst Dusk, Lv8 Dragonfire, Lv8 (Max Rank) **Brisingr** (blue flame aura, rising embers, ignition sound, `[B]` Flame toggle, and Shadow Duel `[F]` **Blaze Surge** after 2 clean hits: breaks guard for 2 Ghost HP + 8 bonus XP).',
    '- **Ranks**: Lv1 Novice Page (0), Lv2 Yard Squire (120), Lv3 Apprentice Swordsman (300), Lv4 Guard Keeper (550), Lv5 Edge Specialist (900), Lv6 Free Scholar (1350), Lv7 Blade Warden (1900), Lv8 Sword Master (2600).',
    '- **Safety**: 6-foot bubble, safety glasses, inspect 3D-print layer lines, open collapsible gently, air drills only (+15 XP daily for all 5 checks).',
    '',
    `Current user context: Viewing "${safeTab}" screen, Rank Lv ${safeLevel} (${safeRank}), Equipped blade: ${safeBlade}, Shadow Duel wins: ${safeWins}.`,
    '',
    'Reply formatting rules:',
    '- Concise, friendly, accurate (2–5 short sentences or clean "- " bullets). Use **bold** for labels. No headers (#), no code blocks, no emojis.',
    '- Never mention or guess secrets or env var values.',
  ].join('\n');
}

const COACH_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'Short helpful coach message in the active persona (markdown **bold** and "- " bullets only, no headers).' },
    actions: {
      type: 'array',
      description: 'Safe immediate app actions requested by the user (empty array if none requested).',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'switch_tab',
              'open_video',
              'set_video_view',
              'start_timer',
              'pause_timer',
              'reset_timer',
              'start_duel',
              'start_reaction',
              'equip_blade',
              'set_persona',
              'set_guard_mode',
            ],
          },
          label: { type: 'string', description: 'Short label like "Opened High Parry video" or "Equipped Copper Ember".' },
          tab: { type: 'string' },
          videoId: { type: 'string' },
          play: { type: 'boolean' },
          view: { type: 'string' },
          preset: { type: 'integer' },
          pace: { type: 'number' },
          hard: { type: 'boolean' },
          input: { type: 'string' },
          speed: { type: 'number' },
          length: { type: 'integer' },
          pool: { type: 'string' },
          bladeId: { type: 'string' },
          persona: { type: 'string' },
          mode: { type: 'string' },
        },
        required: ['type', 'label'],
      },
    },
    customDrill: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            title: { type: 'string' },
            mode: { type: 'string', enum: ['reaction', 'sequence'] },
            durationSeconds: { type: 'integer' },
            paceSeconds: { type: 'number' },
            description: { type: 'string' },
            callouts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  cmd: { type: 'string', description: 'Short uppercase callout like "PASS LEFT!" or "VOM TAG!"' },
                  speak: { type: 'string', description: 'Text to speak aloud.' },
                  hint: { type: 'string', description: 'One concise coaching cue.' },
                  seconds: { type: 'integer', description: 'Seconds for this step (used when mode is sequence).' },
                },
                required: ['cmd', 'speak', 'hint'],
              },
            },
          },
          required: ['title', 'mode', 'durationSeconds', 'paceSeconds', 'description', 'callouts'],
        },
      ],
    },
  },
  required: ['reply', 'actions', 'customDrill'],
};

const POSTURE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    detectedGuard: { type: 'string', description: 'Best match: Vom Tag, Pflug, Ochs, Alber, Ready Stance, or Unclear.' },
    score: { type: 'integer', description: 'Overall posture & guard score from 1 to 10 (0 if no clear person/sword visible).' },
    summary: { type: 'string', description: '1-2 sentence encouraging critique in the active persona.' },
    bladeAngle: { type: 'string', description: 'Short note on blade line/angle (or visibility tip).' },
    shoulders: { type: 'string', description: 'Short note on shoulders, torso, and stance.' },
    quickFix: { type: 'string', description: 'One actionable tip to level up immediately.' },
  },
  required: ['detectedGuard', 'score', 'summary', 'bladeAngle', 'shoulders', 'quickFix'],
};

function getApiErrorPayload(err: unknown): { status: number; message: string } {
  const anyErr = err as { status?: number; code?: number; message?: string } | undefined;
  const statusNum = Number(anyErr?.status || anyErr?.code || 0);
  const rawMsg = typeof anyErr?.message === 'string' ? anyErr.message : '';

  if (/API_KEY|API key|not configured|permission|UNAUTHENTICATED/i.test(rawMsg) || statusNum === 401 || statusNum === 403) {
    return {
      status: 403,
      message: 'Sword Coach needs a valid Gemini API key configured on the server (Settings > Secrets).',
    };
  }
  if (statusNum === 429 || /quota|rate limit|RESOURCE_EXHAUSTED/i.test(rawMsg)) {
    return {
      status: 429,
      message: 'Sword Coach is temporarily rate-limited. Wait a few seconds and try again.',
    };
  }
  if (statusNum === 400) {
    return {
      status: 400,
      message: 'Could not process that request. Try again with a shorter message or clearer photo.',
    };
  }
  return {
    status: 502,
    message: 'Sword Coach could not reach the AI service right now. Please try again.',
  };
}

function getAiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function safeParseJson<T>(text: string | undefined): T | null {
  if (!text) return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // 1) Main Sword Coach Chat + Actions + Custom Drill Generator
  app.post('/api/coach', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !apiKey.trim()) {
      res.status(403).json({
        error: 'Sword Coach is unavailable until GEMINI_API_KEY is added in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as { messages?: unknown; context?: CoachContext } | undefined;
    const messages = sanitizeMessages(body?.messages);
    if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
      res.status(400).json({ error: 'Please enter a sword training question first.' });
      return;
    }

    const priorTurns = messages.slice(0, -1);
    const latestQuestion = messages[messages.length - 1].text;

    const inputText = priorTurns.length > 0
      ? [
          'Recent conversation:',
          ...priorTurns.map((m) => (m.role === 'user' ? `User: ${m.text}` : `Coach: ${m.text}`)),
          '',
          `User: ${latestQuestion}`,
        ].join('\n')
      : latestQuestion;

    try {
      const ai = getAiClient(apiKey);
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputText,
        system_instruction: buildSystemInstruction(body?.context),
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: COACH_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const parsed = safeParseJson<{
        reply?: unknown;
        actions?: unknown;
        customDrill?: unknown;
      }>(interaction.output_text);

      if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
        res.json({
          reply: parsed.reply.trim().slice(0, 1800),
          actions: sanitizeActions(parsed.actions),
          customDrill: sanitizeCustomDrill(parsed.customDrill),
        });
        return;
      }

      const fallbackReply = (interaction.output_text || '').trim();
      if (!fallbackReply) {
        res.status(502).json({ error: 'Sword Coach returned an empty reply. Please try again.' });
        return;
      }
      res.json({ reply: fallbackReply.slice(0, 1800), actions: [], customDrill: null });
    } catch (err) {
      const mapped = getApiErrorPayload(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2) Camera Snapshot Posture Check (Single Frame, Never Stored)
  app.post('/api/coach/posture', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !apiKey.trim()) {
      res.status(403).json({
        error: 'Posture Check needs GEMINI_API_KEY configured in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      imageBase64?: unknown;
      mimeType?: unknown;
      targetGuard?: unknown;
      persona?: unknown;
    } | undefined;

    const rawData = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = body?.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    const targetGuard = typeof body?.targetGuard === 'string' ? body.targetGuard.trim().slice(0, 30) : 'Auto-Detect';
    const persona = normalizePersona(body?.persona);

    if (!rawData || rawData.length < 200 || rawData.length > 3_200_000) {
      res.status(400).json({ error: 'Snapshot image was missing or too large. Please try again.' });
      return;
    }
    const cleanBase64 = rawData.replace(/^data:image\/(jpeg|jpg|png);base64,/i, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      res.status(400).json({ error: 'Invalid snapshot format.' });
      return;
    }

    try {
      const ai = getAiClient(apiKey);
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: `Analyze this single solo sword training snapshot. Intended guard: "${targetGuard}". Give honest, safe, encouraging feedback on blade angle, shoulders/posture, and one quick fix. If no person or sword is clearly visible, set score to 0 and explain kindly how to step back into frame.`,
          },
        ],
        system_instruction: [
          'You are the Posture Check AI inside Solo Sword Trainer (HEMA German longsword solo air-drills).',
          getPersonaPromptBlock(persona),
          'Core guards: Vom Tag (high by right ear, blade angled back/up), Pflug (low by hip, point aims at chest), Ochs (high by forehead protecting hands), Alber (low in front, point down).',
          'Return strictly valid JSON matching the schema. Keep every field concise (1-2 sentences max). Never comment on background clutter or personal identity; focus strictly on stance, shoulders, grip, and blade line.',
        ].join('\n'),
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: POSTURE_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const parsed = safeParseJson<{
        detectedGuard?: unknown;
        score?: unknown;
        summary?: unknown;
        bladeAngle?: unknown;
        shoulders?: unknown;
        quickFix?: unknown;
      }>(interaction.output_text);

      if (!parsed || typeof parsed.summary !== 'string') {
        res.status(502).json({ error: 'Posture Check could not read that snapshot. Try better lighting and step back.' });
        return;
      }

      const scoreNum = Number(parsed.score);
      res.json({
        detectedGuard: typeof parsed.detectedGuard === 'string' ? parsed.detectedGuard.slice(0, 40) : 'Unclear',
        score: Number.isFinite(scoreNum) ? Math.max(0, Math.min(10, Math.round(scoreNum))) : 0,
        summary: parsed.summary.trim().slice(0, 400),
        bladeAngle: typeof parsed.bladeAngle === 'string' ? parsed.bladeAngle.trim().slice(0, 260) : 'Hold blade in full view.',
        shoulders: typeof parsed.shoulders === 'string' ? parsed.shoulders.trim().slice(0, 260) : 'Keep shoulders relaxed and knees soft.',
        quickFix: typeof parsed.quickFix === 'string' ? parsed.quickFix.trim().slice(0, 260) : 'Step back slightly so your hips and blade tip fit inside the frame.',
      });
    } catch (err) {
      const mapped = getApiErrorPayload(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3) Live Shadow Duel Persona / Boss Trash-Talk One-Liner
  app.post('/api/coach/taunt', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !apiKey.trim()) {
      res.status(403).json({ error: 'Missing GEMINI_API_KEY on server.' });
      return;
    }

    const body = req.body as {
      event?: unknown;
      persona?: unknown;
      context?: CoachContext;
    } | undefined;

    const event = typeof body?.event === 'string' ? body.event.slice(0, 24) : 'start';
    const persona = normalizePersona(body?.persona);
    const ctx = body?.context;
    const rank = typeof ctx?.rank === 'string' ? ctx.rank.slice(0, 32) : 'Novice Page';
    const blade = typeof ctx?.blade === 'string' ? ctx.blade.slice(0, 32) : 'Forged Gold';
    const hearts = Number.isFinite(Number(ctx?.duelHearts)) ? Math.max(0, Math.min(3, Math.round(Number(ctx?.duelHearts)))) : 3;
    const ghostHP = Number.isFinite(Number(ctx?.duelGhostHP)) ? Math.max(0, Math.min(6, Math.round(Number(ctx?.duelGhostHP)))) : 6;
    const combo = Number.isFinite(Number(ctx?.duelCombo)) ? Math.max(0, Math.min(20, Math.round(Number(ctx?.duelCombo)))) : 0;

    try {
      const ai = getAiClient(apiKey);
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Write ONE punchy line (under 18 words, plain text, no quotes, no emojis) for Shadow Duel event "${event}". Player is Rank "${rank}" wielding "${blade}". Player Hearts: ${hearts}/3, Ghost HP: ${ghostHP}/6, Combo: ${combo}x.`,
        system_instruction: [
          getPersonaPromptBlock(persona),
          'Stay family-friendly and fun. Output ONLY the single spoken line — no labels, no markdown, no emojis.',
        ].join('\n'),
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const line = (interaction.output_text || '').replace(/^["'\s]+|["'\s]+$/g, '').trim().slice(0, 160);
      if (!line) {
        res.status(502).json({ error: 'Empty taunt returned.' });
        return;
      }
      res.json({ line });
    } catch (err) {
      const mapped = getApiErrorPayload(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '.');
    const publicDir = path.resolve(__dirname, '..', 'public');
    const resolvedDist = fs.existsSync(path.join(distDir, 'index.html'))
      ? distDir
      : path.resolve(__dirname, 'dist');
    const resolvedPublic = fs.existsSync(publicDir)
      ? publicDir
      : path.resolve(__dirname, 'public');

    if (fs.existsSync(resolvedPublic)) {
      app.use('/assets', express.static(path.join(resolvedPublic, 'assets')));
    }
    app.use(express.static(resolvedDist));
    app.get(/.*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(resolvedDist, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Solo Sword Trainer server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
