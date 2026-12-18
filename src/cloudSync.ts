import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface SaveDataPayload {
  xp: number;
  sessionsDone: number;
  streak: number;
  lastTrainDay: string;
  safetyBonusDay: string;
  reps: Record<string, number>;
  lifetimeReps: number;
  goalBonusClaimed: Record<string, string>;
  guardsVisited: Record<string, boolean>;
  holdsDone: number;
  safety: boolean[];
  equippedBlade: string;
  quizCorrectTotal: number;
  quizBestStreak: number;
  reactionRoundsDone: number;
  reactionBestCount: number;
  duelWins: number;
  duelBestCombo: number;
  duelBestXP: number;
  duelSens: 'low' | 'normal' | 'high';
  showGhost: boolean;
  videoCamView: 'side' | 'top';
}

export type SyncStatus = 'guest' | 'loading' | 'saving' | 'saved' | 'offline' | 'error';

export interface CloudUserInfo {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
// Always pass firebaseConfig.firestoreDatabaseId explicitly
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Enforce persistent sign-in across tab, app, and browser closes
const persistenceReady: Promise<void> = (async () => {
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch (err) {
      console.warn('Could not enforce local auth persistence:', err);
    }
  }
})();

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

const DAY_RE = /^(|[0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const ID_RE = /^[a-zA-Z0-9_-]+$/;

function clampInt(val: unknown, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

function cleanDay(val: unknown): string {
  const s = typeof val === 'string' ? val.trim().slice(0, 16) : '';
  return DAY_RE.test(s) ? s : '';
}

function cleanRepsMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 30);
  for (const [k, v] of entries) {
    if (k.length >= 1 && k.length <= 40 && ID_RE.test(k)) {
      out[k] = clampInt(v, 1000000);
    }
  }
  return out;
}

function cleanGoalMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 30);
  for (const [k, v] of entries) {
    if (k.length >= 1 && k.length <= 40 && ID_RE.test(k)) {
      const day = cleanDay(v);
      if (day) out[k] = day;
      else if (v === true) out[k] = '1970-01-01';
    }
  }
  return out;
}

function cleanVisitedMap(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 16);
  for (const [k, v] of entries) {
    if (k.length >= 1 && k.length <= 40 && ID_RE.test(k) && Boolean(v)) {
      out[k] = true;
    }
  }
  if (Object.keys(out).length === 0) out['vom-tag'] = true;
  return out;
}

function cleanSafety(raw: unknown): boolean[] {
  const out = [false, false, false, false, false];
  if (Array.isArray(raw)) {
    for (let i = 0; i < 5; i++) out[i] = Boolean(raw[i]);
  }
  return out;
}

function sanitizeSavePayload(raw: Partial<SaveDataPayload>): SaveDataPayload {
  const blade =
    typeof raw.equippedBlade === 'string' &&
    raw.equippedBlade.length >= 1 &&
    raw.equippedBlade.length <= 40 &&
    ID_RE.test(raw.equippedBlade)
      ? raw.equippedBlade
      : 'forged-gold';
  const sens = raw.duelSens === 'low' || raw.duelSens === 'high' ? raw.duelSens : 'normal';
  const camView = raw.videoCamView === 'top' ? 'top' : 'side';
  return {
    xp: clampInt(raw.xp, 10000000),
    sessionsDone: clampInt(raw.sessionsDone, 100000),
    streak: clampInt(raw.streak, 10000),
    lastTrainDay: cleanDay(raw.lastTrainDay),
    safetyBonusDay: cleanDay(raw.safetyBonusDay),
    reps: cleanRepsMap(raw.reps),
    lifetimeReps: clampInt(raw.lifetimeReps, 10000000),
    goalBonusClaimed: cleanGoalMap(raw.goalBonusClaimed),
    guardsVisited: cleanVisitedMap(raw.guardsVisited),
    holdsDone: clampInt(raw.holdsDone, 1000000),
    safety: cleanSafety(raw.safety),
    equippedBlade: blade,
    quizCorrectTotal: clampInt(raw.quizCorrectTotal, 1000000),
    quizBestStreak: clampInt(raw.quizBestStreak, 100000),
    reactionRoundsDone: clampInt(raw.reactionRoundsDone, 100000),
    reactionBestCount: clampInt(raw.reactionBestCount, 10000),
    duelWins: clampInt(raw.duelWins, 100000),
    duelBestCombo: clampInt(raw.duelBestCombo, 10000),
    duelBestXP: clampInt(raw.duelBestXP, 1000000),
    duelSens: sens,
    showGhost: raw.showGhost !== undefined ? Boolean(raw.showGhost) : true,
    videoCamView: camView,
  };
}

function mergeSaves(localRaw: Partial<SaveDataPayload>, cloudRaw: Partial<SaveDataPayload>): SaveDataPayload {
  const local = sanitizeSavePayload(localRaw);
  const cloud = sanitizeSavePayload(cloudRaw);
  const primary = cloud.xp >= local.xp ? cloud : local;
  const secondary = cloud.xp >= local.xp ? local : cloud;

  const mergedReps: Record<string, number> = { ...secondary.reps };
  for (const [k, v] of Object.entries(primary.reps)) {
    mergedReps[k] = Math.max(mergedReps[k] || 0, v);
  }

  const mergedGoals: Record<string, string> = { ...secondary.goalBonusClaimed };
  for (const [k, v] of Object.entries(primary.goalBonusClaimed)) {
    if (!mergedGoals[k] || v > mergedGoals[k]) mergedGoals[k] = v;
  }

  const mergedGuards: Record<string, boolean> = {
    ...secondary.guardsVisited,
    ...primary.guardsVisited,
  };

  const mergedSafety = [0, 1, 2, 3, 4].map((i) => Boolean(primary.safety[i] || secondary.safety[i]));

  const latestTrainDay =
    cloud.lastTrainDay >= local.lastTrainDay ? cloud.lastTrainDay : local.lastTrainDay;
  const latestSafetyDay =
    cloud.safetyBonusDay >= local.safetyBonusDay ? cloud.safetyBonusDay : local.safetyBonusDay;

  return sanitizeSavePayload({
    xp: Math.max(local.xp, cloud.xp),
    sessionsDone: Math.max(local.sessionsDone, cloud.sessionsDone),
    streak: Math.max(local.streak, cloud.streak),
    lastTrainDay: latestTrainDay,
    safetyBonusDay: latestSafetyDay,
    reps: mergedReps,
    lifetimeReps: Math.max(local.lifetimeReps, cloud.lifetimeReps),
    goalBonusClaimed: mergedGoals,
    guardsVisited: mergedGuards,
    holdsDone: Math.max(local.holdsDone, cloud.holdsDone),
    safety: mergedSafety,
    equippedBlade: primary.equippedBlade,
    quizCorrectTotal: Math.max(local.quizCorrectTotal, cloud.quizCorrectTotal),
    quizBestStreak: Math.max(local.quizBestStreak, cloud.quizBestStreak),
    reactionRoundsDone: Math.max(local.reactionRoundsDone, cloud.reactionRoundsDone),
    reactionBestCount: Math.max(local.reactionBestCount, cloud.reactionBestCount),
    duelWins: Math.max(local.duelWins, cloud.duelWins),
    duelBestCombo: Math.max(local.duelBestCombo, cloud.duelBestCombo),
    duelBestXP: Math.max(local.duelBestXP, cloud.duelBestXP),
    duelSens: primary.duelSens,
    showGhost: primary.showGhost,
    videoCamView: primary.videoCamView,
  });
}

class CloudSyncBridge {
  private currentUser: User | null = null;
  private docExists = false;
  private lastSavedJson = '';
  private saveTimer: number | null = null;
  private pendingPayload: SaveDataPayload | null = null;
  private status: SyncStatus = 'guest';
  private authReady = false;
  private listeners = new Set<(status: SyncStatus, user: CloudUserInfo | null) => void>();
  private onMergeCallback: ((merged: SaveDataPayload, info: { source: 'cloud' | 'merged' | 'created' }) => void) | null = null;
  private getLocalCallback: (() => Partial<SaveDataPayload>) | null = null;
  private onAuthReadyCallback: ((user: CloudUserInfo | null) => void) | null = null;

  public init(opts: {
    getLocalSave: () => Partial<SaveDataPayload>;
    onApplySave: (merged: SaveDataPayload, info: { source: 'cloud' | 'merged' | 'created' }) => void;
    onAuthState?: (status: SyncStatus, user: CloudUserInfo | null) => void;
    onAuthReady?: (user: CloudUserInfo | null) => void;
  }): void {
    this.getLocalCallback = opts.getLocalSave;
    this.onMergeCallback = opts.onApplySave;
    this.onAuthReadyCallback = opts.onAuthReady || null;
    if (opts.onAuthState) this.listeners.add(opts.onAuthState);

    void persistenceReady.then(() => {
      onAuthStateChanged(auth, async (user) => {
        this.currentUser = user;
        this.authReady = true;
        if (user) {
          this.emit('loading');
          this.onAuthReadyCallback?.(this.userInfo());
          await this.loadAndMergeOnSignIn(user);
        } else {
          this.docExists = false;
          this.lastSavedJson = '';
          this.emit('guest');
          this.onAuthReadyCallback?.(null);
        }
      });
    });

    const flush = () => {
      if (this.pendingPayload && this.currentUser) {
        void this.writeNow(this.pendingPayload);
      }
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  public isAuthReady(): boolean {
    return this.authReady;
  }

  public getUser(): CloudUserInfo | null {
    return this.userInfo();
  }

  public getStatus(): SyncStatus {
    return this.status;
  }

  private userInfo(): CloudUserInfo | null {
    if (!this.currentUser) return null;
    return {
      uid: this.currentUser.uid,
      displayName: this.currentUser.displayName || 'Sword Trainer',
      email: this.currentUser.email || '',
      photoURL: this.currentUser.photoURL || '',
    };
  }

  private emit(status: SyncStatus): void {
    this.status = status;
    const u = this.userInfo();
    this.listeners.forEach((fn) => fn(status, u));
  }

  private saveDocPath(uid: string): string {
    return `users/${uid}/saves/progress`;
  }

  private async loadAndMergeOnSignIn(user: User): Promise<void> {
    const path = this.saveDocPath(user.uid);
    const ref = doc(db, 'users', user.uid, 'saves', 'progress');
    try {
      const snap = await getDoc(ref);
      const localSave = sanitizeSavePayload(this.getLocalCallback ? this.getLocalCallback() : {});

      if (!snap.exists()) {
        this.docExists = false;
        this.onMergeCallback?.(localSave, { source: 'created' });
        await this.writeNow(localSave);
        return;
      }

      this.docExists = true;
      const cloudRaw = snap.data() as Partial<SaveDataPayload>;
      const cloudClean = sanitizeSavePayload(cloudRaw);
      const merged = mergeSaves(localSave, cloudClean);

      const mergedJson = JSON.stringify(merged);
      const cloudJson = JSON.stringify(cloudClean);
      this.onMergeCallback?.(merged, { source: mergedJson === cloudJson ? 'cloud' : 'merged' });

      if (mergedJson !== cloudJson) {
        await this.writeNow(merged);
      } else {
        this.lastSavedJson = mergedJson;
        this.emit('saved');
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        this.emit('offline');
        return;
      }
      this.emit('error');
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  public async signInWithGoogle(): Promise<CloudUserInfo> {
    await persistenceReady;
    const cred = await signInWithPopup(auth, googleProvider);
    this.currentUser = cred.user;
    return this.userInfo()!;
  }

  public async signOutUser(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.pendingPayload && this.currentUser) {
      await this.writeNow(this.pendingPayload);
    }
    await signOut(auth);
  }

  public scheduleSave(raw: Partial<SaveDataPayload>): void {
    if (!this.currentUser) return;
    const clean = sanitizeSavePayload(raw);
    const json = JSON.stringify(clean);
    if (json === this.lastSavedJson && !this.pendingPayload) return;

    this.pendingPayload = clean;
    this.emit('saving');
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      if (this.pendingPayload) {
        const toWrite = this.pendingPayload;
        this.pendingPayload = null;
        void this.writeNow(toWrite);
      }
    }, 1200);
  }

  public async forceResetCloud(cleanReset: Partial<SaveDataPayload>): Promise<void> {
    if (!this.currentUser) return;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.pendingPayload = null;
    const path = this.saveDocPath(this.currentUser.uid);
    const ref = doc(db, 'users', this.currentUser.uid, 'saves', 'progress');
    const clean = sanitizeSavePayload(cleanReset);
    try {
      this.emit('saving');
      if (this.docExists) {
        await deleteDoc(ref);
        this.docExists = false;
      }
      await setDoc(ref, {
        ...clean,
        ownerId: this.currentUser.uid,
        schemaVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      this.docExists = true;
      this.lastSavedJson = JSON.stringify(clean);
      this.emit('saved');
    } catch (error) {
      this.emit('error');
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  private async writeNow(payload: SaveDataPayload): Promise<void> {
    const user = this.currentUser;
    if (!user) return;
    const clean = sanitizeSavePayload(payload);
    const json = JSON.stringify(clean);
    if (this.docExists && json === this.lastSavedJson) {
      this.emit('saved');
      return;
    }

    const path = this.saveDocPath(user.uid);
    const ref = doc(db, 'users', user.uid, 'saves', 'progress');
    this.emit('saving');
    try {
      if (!this.docExists) {
        await setDoc(ref, {
          ...clean,
          ownerId: user.uid,
          schemaVersion: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        this.docExists = true;
      } else {
        await updateDoc(ref, {
          ...clean,
          updatedAt: serverTimestamp(),
        });
      }
      this.lastSavedJson = json;
      this.emit('saved');
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        this.pendingPayload = clean;
        this.emit('offline');
        return;
      }
      this.emit('error');
      const errStr = error instanceof Error ? error.message : String(error);
      if (/Quota exceeded/i.test(errStr)) {
        console.error('Firestore daily quota exceeded — progress stays saved locally until midnight Pacific.');
      }
      handleFirestoreError(error, this.docExists ? OperationType.UPDATE : OperationType.CREATE, path);
    }
  }
}

declare global {
  interface Window {
    SSTCloud?: CloudSyncBridge;
  }
}

window.SSTCloud = new CloudSyncBridge();
