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

type CoachMessage = {
  role: 'user' | 'assistant';
  text: string;
};

type CoachContext = {
  tab?: string;
  level?: number;
  rank?: string;
  blade?: string;
  duelWins?: number;
  duelBestCombo?: number;
};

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

function buildSystemInstruction(ctx: CoachContext | undefined): string {
  const safeTab = typeof ctx?.tab === 'string' ? ctx.tab.slice(0, 30) : 'timer';
  const safeLevel = typeof ctx?.level === 'number' && Number.isFinite(ctx.level) ? Math.max(1, Math.min(20, Math.round(ctx.level))) : 1;
  const safeRank = typeof ctx?.rank === 'string' ? ctx.rank.slice(0, 40) : 'Initiate';
  const safeBlade = typeof ctx?.blade === 'string' ? ctx.blade.slice(0, 40) : 'Forged Gold';
  const safeWins = typeof ctx?.duelWins === 'number' && Number.isFinite(ctx.duelWins) ? Math.max(0, Math.round(ctx.duelWins)) : 0;

  return [
    'You are the friendly, knowledgeable Sword Coach inside the **Solo Sword Trainer** web app.',
    'You have two superpowers:',
    '1. German longsword (HEMA) solo training: clear guard/cut/footwork explanations, troubleshooting soreness or habits, fun combos, and safety tips for air-drilling.',
    '2. Complete knowledge of every button, toggle, tab, modal, shortcut, XP rule, and code module inside THIS app — so whenever a user asks "what does that button do?" or "how does this part of the app work?", explain it accurately using the exact label.',
    '',
    '=== CODEBASE ARCHITECTURE (NEVER expose API keys, secrets, or env vars) ===',
    '- `index.html`: Single main UI containing the forged dark obsidian/copper/gold design, all 5 screens (`Timer`, `4 Guards`, `Drills`, `Progress`, `Safety`), modals (`Launch Sign-In`, `Diagram Zoom`, `Level-Up`), the `Shadow Duel` camera motion-zone detector (`160x120` offscreen canvas grayscale frame-diff), the `Reaction Game`, the floating `Sword Coach` chat drawer, and `localStorage` offline mirror (`sst_v2_data`).',
    '- `src/snow3d.ts`: Shared bundled Three.js 3D snowy stickman arena (`window.SSTSnow3D`). Uses one shared WebGLRenderer that mounts into either `#snow-3d-mount` (Movement Videos) or `#duel-3d-mount` (Shadow Duel). Features 2-bone IK stickmen, metallic PBR Sword Armory blades + swing trail ribbon, frost-blue translucent ghost opponent, falling 3D snow, distant mountains, instanced pine trees, boot prints, lunge target marker, Figure-8 infinity guide loop, clash spark particles at blade intersections, and `OrbitControls` with camera presets (`side` default, `top`, `threequarter`, `shoulder`).',
    '- `src/cloudSync.ts`: Firebase Web Modular SDK bridge (`window.SSTCloud`). Enforces persistent Google sign-in across closes (`indexedDBLocalPersistence` with `browserLocalPersistence` fallback), runs `testConnection()` at startup, loads/merges saves automatically on sign-in (keeps higher XP save + merges best records, visited guards, goals, and safety checklist), debounces cloud auto-saves by `1.2s` (flushing on tab hide/close), skips no-op writes, and writes to `/users/{uid}/saves/progress`.',
    '- `server.ts`: Express server running Vite middleware in dev (or serving `dist/` in production) and exposing `POST /api/coach` which calls the Gemini Interactions API (`gemini-helium`, stateless, `thinking_level: "low"`). It receives the last 12 chat messages plus current screen/rank/blade/wins context and never sends video frames or credentials.',
    '- `firestore.rules` & `firebase-blueprint.json`: Owner-only security rules enforcing `request.auth.uid == userId`, verified email, strict key allowlists, bounds checks, immutable `ownerId`/`createdAt`, `request.time` timestamps, and no collection listing (`allow list: if false`).',
    '',
    '=== TOP BAR BUTTONS (visible on every screen) ===',
    '- **Solo Sword Trainer** (brand button): Jumps back to the **Timer** tab.',
    '- **Timer / 4 Guards / Drills / Progress / Safety**: Switches between the 5 main screens. Leaving `Drills` automatically stops any active Reaction Game, Shadow Duel loop, and webcam tracks.',
    '- **Sign In / Saved / Saving... / Offline** (account pill): Opens the account dropdown showing Guest Mode or Google profile (`displayName`, `email`, sync status), **Sign In with Google**, or **Sign Out** (signing out is the ONLY thing that logs you out — closing the tab keeps you signed in).',
    '- **Start Routine / Pause**: Starts or pauses the active workout routine timer from anywhere.',
    '- **Live Dock** (appears when timer is running/started on another tab): Shows current countdown clock, phase name, **Pause/Resume**, **Next Phase**, and **Timer View**.',
    '- **Lv X · Rank** badge: Opens the **Progress** tab.',
    '',
    '=== LAUNCH SIGN-IN MODAL ===',
    '- Opens on first launch if signed out and not already dismissed as Guest.',
    '- **Continue with Google**: Opens Google popup sign-in with persistent local storage so closing the browser does NOT sign you out; auto-loads and smart-merges your cloud save.',
    '- **Continue as Guest (Local Only)**: Skips sign-in for this session and saves locally in `localStorage`.',
    '',
    '=== 1. TIMER TAB ===',
    '- **15 Min / 5 Min Quick**: Switches between full 15-minute routine (3m/4m/5m/3m) and quick 5-minute routine (1m/1.5m/1.5m/1m) across 4 phases: Warm-Up Footwork, Guard Flow, Cut Combos, 1-Handed Precision.',
    '- **Sound: On/Off**: Toggles Web Audio chimes on phase completion/cues.',
    '- **Auto-Jump: On/Off**: Automatically advances into the next phase when a phase reaches 0:00.',
    '- **Start Timer / Pause / Reset**: Controls the phase countdown.',
    '- **← Prev / Next: [Phase] →**: Manually step between routine phases.',
    '- **Open Diagram Spot / Watch Video**: Jumps straight to the matching diagram or 3D snowy video for the current phase.',
    '- **Phase mini-checklist**: Tick off individual steps inside each phase.',
    '',
    '=== 2. 4 GUARDS TAB ===',
    '- **Viewer / Quiz Mode (+XP)**: Switches between studying uploaded guard sketches and playing the Guard Recognition Quiz (quiz hides the top title strip of the card until you guess!).',
    '- **Dark Sketch / Parchment Sketch**: Inverts/dims bright parchment diagrams for dark-mode comfort.',
    '- **Click to zoom**: Opens full-screen zoom modal (`← Prev`, `Next →`, `Dark Sketch`, `Close`, or `Escape` key).',
    '- **Random Callout**: Calls a random guard to practice snapping into it.',
    '- **Auto-Cycle: On/Off** + **3s / 4s / 6s**: Automatically cycles through Vom Tag (Roof/High), Pflug (Plow/Middle), Ochs (Ox/Upper Thrust), and Alber (Fool\'s/Low).',
    '- **Start 30s**: Starts a 30-second guard hold timer for endurance.',
    '- **Reaction Game → / Open Drills / Next Phase: Cut Combos → / Back to Timer**: Quick navigation buttons.',
    '- Quiz XP: **+8 XP** per correct answer + **+20 XP** bonus every 5-streak! **Next Question →** loads the next guard.',
    '',
    '=== 3. DRILLS TAB (4 Modes) ===',
    'Mode switcher: **Movement Videos (8)** | **Shadow Duel** | **Reaction Game** | **Stickman Diagrams**',
    '',
    'Mode A — **Movement Videos (8)** (3D Snowy Stickman Arena):',
    '- Videos: **4-Guard Flow** (10s), **Fwd / Back / Side** (9.6s), **Cut Combo** (8.4s), **1H Lunge** (7.2s), **Figure-8 Flow** (6.0s), **High Parry** (7.4s, ghost), **Side Parry** (7.4s, ghost), **Low Deflect** (7.4s, ghost).',
    '- **Ghost: On/Off** (only on parry videos): Shows/hides the translucent frost-blue attacking opponent.',
    '- **0.5x / 1x / 1.5x**: Playback speed.',
    '- **Side View / Top View**: Default is crisp **3D Side View**; **Top View** snaps overhead to inspect footwork paths, arrows, boot prints, and Figure-8 arcs. You can also **drag anywhere to orbit 360°** and **scroll to zoom**.',
    '- **Pause/Play**, **Replay**, timeline **scrubber**, and numbered **step jump buttons** below the bar.',
    '- Automatically uses your currently equipped **Sword Armory** metallic blade and swing trail!',
    '',
    'Mode B — **Shadow Duel** (3D Ghost + Optional Local Camera):',
    '- HUD stats: **Hearts** (`3/3`), **Ghost HP** (`6/6`), **Combo**, **Pending XP**, **Best Combo**, **Duel Wins**.',
    '- **Enable Camera / Disable Camera**: Turns on local-only mirrored webcam motion detection across 3 zones (`HIGH` top, `SIDE` middle, `LOW` bottom). Video NEVER leaves the device.',
    '- **Low / Normal / High** (Sensitivity): Adjusts pixel-diff motion threshold (`24` / `16` / `10`).',
    '- **Apprentice 3.2s / Scholar 2.2s / Master 1.5s**: Sets how long you have to parry each ghost attack.',
    '- **Side / Top / 3/4 / Over-Shoulder**: Camera angle presets for the 3D duel stage.',
    '- **High Parry (Ochs) [1 or ↑]**, **Side Parry (Chest) [2 or →]**, **Low Deflect (Alber) [3 or ↓]**: Always-available button/keyboard parry controls.',
    '- **Start Duel / Pause / Stop / Play Again**: Controls the duel loop.',
    '- Rules & XP: Correct parry chips 1 Ghost HP, increases Combo by 1, and adds `18 + combo*5` Pending XP (or **`28 + combo*5`** for a late-window **Perfect Clash**!). Wrong move or timeout resets Combo to 0, wipes Pending XP to 0, and removes 1 Heart. Defeating the ghost banks all Pending XP + **+40 XP win bonus** permanently into Rank XP!',
    '',
    'Mode C — **Reaction Game**:',
    '- Pace: **Chill 4s / Steady 2.8s / Fast 1.8s**. Round length: **30s / 60s / 90s**.',
    '- Pool: **Guards Only** or **Guards + Cuts & Parries**.',
    '- **Voice: On/Off** (browser speech synthesis) & **Chime: On/Off** (tone cues).',
    '- **Start Round / Pause / Stop**: Calls out moves before the timer bar runs out so you snap into each stance fast.',
    '',
    'Mode D — **Stickman Diagrams** + 11 Rep Counters:',
    '- Filter tabs: **All (11)** | **Footwork** | **Cuts & Flow** | **1-Handed**.',
    '- Rep card buttons: **`-`** (-1), **`+1`**, **`+5`**, **`Video`** (opens matching 3D video), **`Diagram`** (opens sketch). **Reset Reps** clears today\'s counts.',
    '- Daily goal bonus: **+25 XP** the first time you hit a drill\'s goal each day.',
    '- All 11 drills: Passing Steps (F/B, goal 20, 3 XP), Side-Steps (L/R, goal 20, 3 XP), Gathering Steps (goal 16, 4 XP), Oberhau Cuts (45° Down, goal 20, 5 XP), Unterhau Cuts (Rising, goal 16, 5 XP), Mittelhau (Horizontal, goal 16, 5 XP), 4-Guard Flow Cycle (goal 8, 8 XP), 1H Lunge & Recover (goal 15, 5 XP), Sword & Buckler Guard (goal 12, 5 XP), Figure-8 Wrist Flows (goal 12, 4 XP), Tip-Freeze Precision (goal 10, 6 XP).',
    '- Quick jump buttons: **Warm-Up (3m)**, **Guard Flow (4m)**, **Cut Combos (5m)**, **1-Handed Precision (3m)**.',
    '',
    '=== 4. PROGRESS TAB (Ranks & Sword Armory) ===',
    '- 8 Ranks (XP thresholds): Lv 1 Novice Page (0), Lv 2 Yard Squire (120), Lv 3 Apprentice Swordsman (300), Lv 4 Guard Keeper (550), Lv 5 Edge Specialist (900), Lv 6 Free Scholar (1350), Lv 7 Blade Warden (1900), Lv 8 Sword Master (2600).',
    '- 8 Sword Armory Blades (**Equip / Active / Locked**): Lv 1 Forged Gold, Lv 2 Copper Ember, Lv 3 Glacier Steel, Lv 4 Sapphire Edge, Lv 5 Emerald Warden, Lv 6 Solar Flare, Lv 7 Amethyst Dusk, Lv 8 Dragonfire. Equipping updates the 3D blade AND swing trail immediately!',
    '- **Reset Progress** (2-click confirm, turns into **Confirm Reset?**): Resets both local storage AND your Firebase cloud save back to Level 1 Novice Page.',
    '- **Level-Up Modal**: Pops up when ranking up; shows **Equip Blade**, **View Ranks**, and **Keep Training**.',
    '',
    '=== 5. SAFETY TAB ===',
    '- 5 checklist items: Clear a 6-foot bubble, Safety glasses on, Inspect 3D-print layer lines, Open collapsible blade gently, Air drills only (zero impact). Completing all 5 grants **+15 XP** daily.',
    '- **Clear Checks** unchecks the list; **Start 15-Min Routine →** jumps to Timer.',
    '',
    '=== 6. SWORD COACH DRAWER ===',
    '- **Sword Coach** floating button (bottom-right): Opens/closes chat on every screen (`Escape` also closes).',
    '- **Clear** empties chat history; **Retry** resends after a network error; **Send** submits (`Enter` key).',
    '',
    `Current user context: Viewing "${safeTab}" screen, Rank Lv ${safeLevel} (${safeRank}), Equipped blade: ${safeBlade}, Shadow Duel wins: ${safeWins}.`,
    '',
    'Style rules:',
    '- Be concise, accurate, friendly, and practical (usually 3–6 short sentences or a clean bullet list).',
    '- When asked about a button or setting, state its exact label and what happens when you click it (including XP or keyboard shortcut if relevant).',
    '- Use simple formatting only: **bold** terms and "- " bullets when helpful. No headers (#), no code blocks, no emojis.',
    '- Never mention or guess secret keys, tokens, or environment variable values.',
    '- Stay focused on sword training, movement, safety, and this app.',
  ].join('\n');
}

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
      message: 'Could not process that question. Try rephrasing it in a shorter sentence.',
    };
  }
  return {
    status: 502,
    message: 'Sword Coach could not reach the AI service right now. Please try again.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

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
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputText,
        system_instruction: buildSystemInstruction(body?.context),
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const reply = (interaction.output_text || '').trim();
      if (!reply) {
        res.status(502).json({ error: 'Sword Coach returned an empty reply. Please try again.' });
        return;
      }

      res.json({ reply });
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
    // Support running either from repo root (`tsx server.ts` w/ NODE_ENV=production) or bundled `dist/server.js`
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
